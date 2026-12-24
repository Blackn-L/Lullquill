//! 跨平台的 OS 级原子「无覆盖重命名」。
//!
//! 语义等价于「若目标目录项已存在则失败（`AlreadyExists`），否则原子地把源目录项改名为目标名」：
//! - Windows：`MoveFileExW` 不带 `MOVEFILE_REPLACE_EXISTING`；
//! - Linux：`renameat2(AT_FDCWD, …, AT_FDCWD, …, RENAME_NOREPLACE)`；
//! - macOS：`renamex_np(…, RENAME_EXCL)`；
//! - 其它平台或文件系统不支持该原语时返回 `ErrorKind::Unsupported` 的中文错误，调用方据此拒绝
//!   操作，绝不退回可能覆盖目标或暴露半个文件的替代方案。
//!
//! 这里只做最小化的系统调用封装；路径校验、进程内串行化与错误信息由调用方负责。

use std::io;
use std::path::Path;

/// 把源路径原子地改名为目标路径，但绝不替换已存在的目标。
///
/// - 目标已存在返回 `ErrorKind::AlreadyExists`，源与目标都保持不变；
/// - 源不存在返回对应的系统错误；
/// - 当前平台/文件系统不支持原子无覆盖重命名时返回 `ErrorKind::Unsupported`。
pub(crate) fn rename_noreplace(from: &Path, to: &Path) -> io::Result<()> {
    os_rename_noreplace(from, to)
}

#[cfg(windows)]
fn os_rename_noreplace(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;

    fn wide(path: &Path) -> Vec<u16> {
        path.as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    let from_wide = wide(from);
    let to_wide = wide(to);
    // SAFETY: 两个缓冲区都是以 NUL 结尾的 UTF-16 字符串，并在调用期间保持存活；
    // 标志位为 0（不传 MOVEFILE_REPLACE_EXISTING / MOVEFILE_COPY_ALLOWED），因此目标存在时原子失败。
    let ok = unsafe { MoveFileExW(from_wide.as_ptr(), to_wide.as_ptr(), 0) };
    if ok != 0 {
        return Ok(());
    }
    let err = io::Error::last_os_error();
    // ERROR_FILE_EXISTS (80) / ERROR_ALREADY_EXISTS (183)：统一归一化为 AlreadyExists，
    // 即使某些 Windows 版本/文件系统没有让 std 的 kind 映射命中。
    match err.raw_os_error() {
        Some(80) | Some(183) => Err(io::Error::new(io::ErrorKind::AlreadyExists, err)),
        _ => Err(err),
    }
}

#[cfg(target_os = "linux")]
fn os_rename_noreplace(from: &Path, to: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    fn c_path(path: &Path) -> io::Result<CString> {
        CString::new(path.as_os_str().as_bytes())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "路径包含 NUL 字符"))
    }

    let from_c = c_path(from)?;
    let to_c = c_path(to)?;
    // SAFETY: 两个 CString 都以 NUL 结尾且在调用期间存活；AT_FDCWD 表示相对当前工作目录解析路径，
    // RENAME_NOREPLACE 保证目标已存在时返回 EEXIST 而不是覆盖。
    let rc = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            from_c.as_ptr(),
            libc::AT_FDCWD,
            to_c.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    if rc == 0 {
        Ok(())
    } else {
        Err(classify_unix_error(io::Error::last_os_error()))
    }
}

#[cfg(target_os = "macos")]
fn os_rename_noreplace(from: &Path, to: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    fn c_path(path: &Path) -> io::Result<CString> {
        CString::new(path.as_os_str().as_bytes())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "路径包含 NUL 字符"))
    }

    let from_c = c_path(from)?;
    let to_c = c_path(to)?;
    // SAFETY: 两个 CString 都以 NUL 结尾且在调用期间存活；RENAME_EXCL 保证目标已存在时失败而不是覆盖。
    let rc = unsafe { libc::renamex_np(from_c.as_ptr(), to_c.as_ptr(), libc::RENAME_EXCL) };
    if rc == 0 {
        Ok(())
    } else {
        Err(classify_unix_error(io::Error::last_os_error()))
    }
}

#[cfg(all(unix, not(any(target_os = "linux", target_os = "macos"))))]
fn os_rename_noreplace(_from: &Path, _to: &Path) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "当前平台不支持原子无覆盖重命名",
    ))
}

#[cfg(not(any(unix, windows)))]
fn os_rename_noreplace(_from: &Path, _to: &Path) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "当前平台不支持原子无覆盖重命名",
    ))
}

/// 把「文件系统/内核不支持该原子原语」的 errno 归一化为 `Unsupported`，其余错误保持原意。
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn classify_unix_error(err: io::Error) -> io::Error {
    let unsupported = matches!(
        err.raw_os_error(),
        Some(code)
            if code == libc::ENOSYS
                || code == libc::EINVAL
                || code == libc::EOPNOTSUPP
    );
    if unsupported {
        io::Error::new(
            io::ErrorKind::Unsupported,
            format!("当前文件系统不支持原子无覆盖重命名（{err}）"),
        )
    } else {
        err
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static NEXT_ID: AtomicU64 = AtomicU64::new(0);

    struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        fn new(tag: &str) -> Self {
            let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!(
                "lullquill-noreplace-test-{}-{tag}-{id}-{nanos}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("创建测试临时目录失败");
            Self { path }
        }

        fn join(&self, name: &str) -> PathBuf {
            self.path.join(name)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn renames_atomically_when_destination_is_absent() {
        let dir = TempDir::new("absent");
        let from = dir.join("源文件 1.png");
        let to = dir.join("目标文件.png");
        fs::write(&from, b"payload").unwrap();

        rename_noreplace(&from, &to).unwrap();

        assert!(!from.exists(), "源目录项应被原子移走");
        assert_eq!(fs::read(&to).unwrap(), b"payload");
    }

    #[test]
    fn refuses_to_replace_existing_destination_and_keeps_both_files() {
        let dir = TempDir::new("existing");
        let from = dir.join("new.png");
        let to = dir.join("existing.png");
        fs::write(&from, b"new-content").unwrap();
        fs::write(&to, b"old-content-must-survive").unwrap();

        let err = rename_noreplace(&from, &to).expect_err("目标已存在时必须失败");
        assert_eq!(
            err.kind(),
            io::ErrorKind::AlreadyExists,
            "实际错误：{err:?}"
        );

        assert_eq!(fs::read(&from).unwrap(), b"new-content");
        assert_eq!(fs::read(&to).unwrap(), b"old-content-must-survive");
    }

    #[test]
    fn repeated_no_replace_rename_cannot_overwrite_a_won_name() {
        let dir = TempDir::new("contention");
        let first = dir.join("a.png");
        let second = dir.join("b.png");
        let target = dir.join("claimed.png");
        fs::write(&first, b"first").unwrap();
        fs::write(&second, b"second").unwrap();

        rename_noreplace(&first, &target).unwrap();
        let err = rename_noreplace(&second, &target).expect_err("第二个改名不得覆盖第一个赢家");
        assert_eq!(
            err.kind(),
            io::ErrorKind::AlreadyExists,
            "实际错误：{err:?}"
        );
        assert_eq!(fs::read(&target).unwrap(), b"first");
        assert_eq!(fs::read(&second).unwrap(), b"second");
        assert!(!first.exists());
    }

    #[test]
    fn missing_source_reports_not_found_and_creates_nothing() {
        let dir = TempDir::new("missing");
        let from = dir.join("missing.png");
        let to = dir.join("dest.png");
        let err = rename_noreplace(&from, &to).expect_err("源不存在应失败");
        assert_eq!(err.kind(), io::ErrorKind::NotFound, "实际错误：{err:?}");
        assert!(!to.exists());
    }
}
