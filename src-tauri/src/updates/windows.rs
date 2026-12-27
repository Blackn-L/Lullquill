use super::{INSTALL_FAILED, UNSUPPORTED};
use std::fs;
use std::io::{self, Cursor, Read};
use std::path::Path;

pub(super) const PORTABLE: &str = "windows-x86_64-portable";

pub(super) fn target() -> Result<(&'static str, &'static str), &'static str> {
    let exe = std::env::current_exe().map_err(|_| UNSUPPORTED)?;
    if !cfg!(all(target_arch = "x86_64", target_env = "msvc"))
        || !exe
            .file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case("lullquill.exe"))
    {
        return Err(UNSUPPORTED);
    }
    // The portable ZIP and installer contain the same program. Only run NSIS
    // if this executable belongs to the registered per-user installation.
    let key = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Lullquill";
    let dir = windows_registry::CURRENT_USER
        .open(key)
        .and_then(|key| key.get_string("InstallLocation"))
        .ok();
    let registered = dir.is_some_and(|value| {
        let installed = Path::new(value.trim_matches('"')).join("lullquill.exe");
        same_file::is_same_file(installed, &exe).unwrap_or(false)
    });
    match (registered, exe.with_file_name("uninstall.exe").is_file()) {
        (true, true) => Ok(("windows-x86_64", "x64-setup.exe")),
        (false, false) => Ok((PORTABLE, "windows-x64-portable.zip")),
        _ => Err(UNSUPPORTED),
    }
}

// A silent NSIS install may close other instances. Refuse it while another
// editor is running, before any installer or executable replacement starts.
pub(super) fn ensure_only_window() -> Result<(), &'static str> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    // SAFETY: the snapshot is closed once, the initialized structure stays
    // alive during enumeration and the filename is bounded by its array.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return Err(INSTALL_FAILED);
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut found = Process32FirstW(snapshot, &mut entry);
        let mut result = Err(INSTALL_FAILED);
        while found != 0 {
            let end = entry
                .szExeFile
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(entry.szExeFile.len());
            if entry.th32ProcessID != std::process::id()
                && String::from_utf16_lossy(&entry.szExeFile[..end])
                    .eq_ignore_ascii_case("lullquill.exe")
            {
                result = Err("请先保存并关闭其他 Lullquill 窗口，再重试更新。");
                break;
            }
            result = Ok(());
            found = Process32NextW(snapshot, &mut entry);
        }
        CloseHandle(snapshot);
        result
    }
}

fn unpack_exe(bytes: &[u8], output: &mut fs::File) -> io::Result<()> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))?;
    let exe = archive.by_name("Lullquill.exe")?;
    let size = exe.size();
    if !(2..=super::MAX_BYTES).contains(&size) || io::copy(&mut exe.take(size + 1), output)? != size
    {
        return Err(io::ErrorKind::InvalidData.into());
    }
    output.sync_all()
}

pub(super) fn replace_portable(bytes: &[u8]) -> io::Result<()> {
    let exe = std::env::current_exe()?;
    let dir = exe.parent().ok_or(io::ErrorKind::NotFound)?;
    let temp = tempfile::tempdir_in(dir)?;
    let replacement = temp.path().join("Lullquill.exe");
    unpack_exe(bytes, &mut fs::File::create_new(&replacement)?)?;
    // self_replace can move the running binary before a later copy fails.
    // Keep a separate fallback on the same volume until the swap succeeds.
    let backup = temp.path().join("previous.exe");
    fs::copy(&exe, &backup)?;
    if let Err(error) = self_replace::self_replace(&replacement) {
        if !exe.exists() && crate::noreplace::rename_noreplace(&backup, &exe).is_err() {
            let _ = temp.keep();
        }
        return Err(error);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn portable_update_reads_only_the_root_program() {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for name in ["docs/Lullquill.exe", "示例文档.md", "Lullquill.exe"] {
            zip.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(name.as_bytes()).unwrap();
        }
        let bytes = zip.finish().unwrap().into_inner();
        let file = tempfile::NamedTempFile::new().unwrap();
        unpack_exe(&bytes, &mut file.reopen().unwrap()).unwrap();
        assert_eq!(fs::read(file.path()).unwrap(), b"Lullquill.exe");
        assert!(unpack_exe(b"bad zip", &mut file.reopen().unwrap()).is_err());
    }
}
