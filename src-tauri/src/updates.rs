//! Daily checks read only the release redirect. Downloads and installation
//! require separate user actions. All URLs and installation paths are native.

use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::future::{abortable, AbortHandle};
use reqwest::{header::LOCATION, redirect::Policy, Client, ClientBuilder, Url};
use semver::Version;
use std::fs::File;
use std::io::{Read, Seek, Write};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

#[cfg(windows)]
mod windows;

const LATEST: &str = "https://github.com/Blackn-L/Lullquill/releases/latest";
const TAG_PATH: &str = "/Blackn-L/Lullquill/releases/tag/v";
const INVALID_RELEASE: &str = "无法确认最新正式版，请稍后重试。";
const DOWNLOAD_FAILED: &str = "无法下载更新，请检查 GitHub 连接后重试。";
const INVALID_PACKAGE: &str = "更新包与版本或平台不符，或签名校验失败。";
const UNSUPPORTED: &str = "当前应用位置或打包方式不支持原地更新，请从发布页下载。";
const NOT_READY: &str = "更新包尚未就绪，请重新下载。";
const INSTALL_FAILED: &str = "安装未完成，请检查写入权限或从发布页下载。";
const MAX_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Default)]
pub struct UpdateState(Mutex<Stage>);

#[derive(Default)]
enum Stage {
    #[default]
    Idle,
    Downloading(u32, AbortHandle),
    Ready(Box<Package>),
    Installing,
}

struct Package {
    update: Update,
    file: File,
}

fn available_release(
    current: &str,
    status: u16,
    location: &str,
) -> Result<Option<String>, &'static str> {
    if !matches!(status, 301 | 302 | 303 | 307 | 308) {
        return Err(INVALID_RELEASE);
    }
    // Only accept an absolute GitHub URL or a root-relative URL for this repo.
    // Never follow the redirect or pass a server-supplied URL to the browser.
    let path = location
        .strip_prefix("https://github.com")
        .unwrap_or(location);
    let tag = path.strip_prefix(TAG_PATH).ok_or(INVALID_RELEASE)?;
    let latest = Version::parse(tag).map_err(|_| INVALID_RELEASE)?;
    if !latest.pre.is_empty() || !latest.build.is_empty() {
        return Err(INVALID_RELEASE);
    }
    let installed = Version::parse(current).map_err(|_| INVALID_RELEASE)?;
    Ok(latest
        .cmp_precedence(&installed)
        .is_gt()
        .then(|| latest.to_string()))
}

#[tauri::command]
pub async fn check_for_updates() -> Result<Option<String>, &'static str> {
    let client = Client::builder()
        .user_agent("Lullquill")
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| "无法初始化更新检查。")?;
    let response = client
        .head(LATEST)
        .send()
        .await
        .map_err(|_| "无法连接 GitHub，请检查网络后重试。")?;
    let location = response
        .headers()
        .get(LOCATION)
        .and_then(|value| value.to_str().ok())
        .ok_or(INVALID_RELEASE)?;
    available_release(
        env!("CARGO_PKG_VERSION"),
        response.status().as_u16(),
        location,
    )
}

// The suffix is also checked against the signed filename. In particular, the
// two macOS archives share a signing key and have the same release version.
fn package_target(_app: &AppHandle) -> Result<(&'static str, &'static str), &'static str> {
    // The CLI can enable tauri/custom-protocol directly on the dependency.
    if tauri::is_dev() {
        return Err(UNSUPPORTED);
    }
    #[cfg(target_os = "macos")]
    {
        let exe = tauri::utils::platform::current_exe().map_err(|_| UNSUPPORTED)?;
        let bundle = exe.ancestors().nth(3).ok_or(UNSUPPORTED)?;
        if !exe.ends_with("Contents/MacOS/lullquill")
            || bundle.extension().is_none_or(|ext| ext != "app")
            || bundle.starts_with("/Volumes")
            || bundle
                .components()
                .any(|part| part.as_os_str() == "AppTranslocation")
        {
            return Err(UNSUPPORTED);
        }
        match std::env::consts::ARCH {
            "aarch64" => Ok(("darwin-aarch64", "macos-aarch64.app.tar.gz")),
            "x86_64" => Ok(("darwin-x86_64", "macos-x64.app.tar.gz")),
            _ => Err(UNSUPPORTED),
        }
    }
    #[cfg(target_os = "linux")]
    {
        use tauri::{utils::config::BundleType, Manager};
        match (
            std::env::consts::ARCH,
            tauri::utils::platform::bundle_type(),
        ) {
            ("x86_64", Some(BundleType::AppImage)) if _app.env().appimage.is_some() => {
                Ok(("linux-x86_64-appimage", "linux-x86_64.AppImage"))
            }
            ("x86_64", Some(BundleType::Deb)) => Ok(("linux-x86_64-deb", "linux-x86_64.deb")),
            _ => Err(UNSUPPORTED),
        }
    }
    #[cfg(windows)]
    {
        windows::target()
    }
}

fn github_redirect(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && match url.host_str() {
            Some("github.com") => url
                .path()
                .starts_with("/Blackn-L/Lullquill/releases/download/"),
            Some("release-assets.githubusercontent.com" | "objects.githubusercontent.com") => true,
            _ => false,
        }
}

fn github_client(builder: ClientBuilder) -> ClientBuilder {
    builder
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() < 5 && github_redirect(attempt.url()) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
}

fn validate_asset(
    version: &str,
    suffix: &str,
    url: &Url,
    signature: &str,
) -> Result<(), &'static str> {
    let parsed = Version::parse(version).map_err(|_| INVALID_RELEASE)?;
    if !parsed.pre.is_empty() || !parsed.build.is_empty() {
        return Err(INVALID_RELEASE);
    }
    let name = format!("Lullquill_{version}_{suffix}");
    let expected =
        format!("https://github.com/Blackn-L/Lullquill/releases/download/v{version}/{name}");
    if url.as_str() != expected {
        return Err(INVALID_PACKAGE);
    }
    // This comment becomes authenticated only after Update::verify succeeds.
    let decoded = STANDARD.decode(signature).map_err(|_| INVALID_PACKAGE)?;
    let signed_name = std::str::from_utf8(&decoded)
        .ok()
        .and_then(|data| data.lines().nth(2))
        .and_then(|line| line.strip_prefix("trusted comment: "))
        .and_then(|line| line.split('\t').find_map(|part| part.strip_prefix("file:")));
    if signed_name != Some(name.as_str()) {
        return Err(INVALID_PACKAGE);
    }
    Ok(())
}

async fn fetch_update(
    app: AppHandle,
    version: &str,
    progress: Channel<u8>,
) -> Result<Package, &'static str> {
    let (target, suffix) = package_target(&app)?;
    let update = app
        .updater_builder()
        .target(target)
        .configure_client(github_client)
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| UNSUPPORTED)?
        .check()
        .await
        .map_err(|_| DOWNLOAD_FAILED)?
        .filter(|update| update.version == version)
        .ok_or("最新版本已变化，请重新检查更新。")?;
    validate_asset(version, suffix, &update.download_url, &update.signature)?;

    // Bound the download even when the response is chunked or misreports its size.
    let client = github_client(Client::builder())
        .user_agent("Lullquill")
        .timeout(Duration::from_secs(900))
        .build()
        .map_err(|_| DOWNLOAD_FAILED)?;
    let mut response = client
        .get(update.download_url.clone())
        .send()
        .await
        .map_err(|_| DOWNLOAD_FAILED)?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(DOWNLOAD_FAILED);
    }
    let length = response.content_length().filter(|n| *n > 0);
    if length.is_some_and(|n| n > MAX_BYTES) {
        return Err(INVALID_PACKAGE);
    }
    let mut bytes = Vec::new();
    let mut last = Instant::now();
    while let Some(chunk) = response.chunk().await.map_err(|_| DOWNLOAD_FAILED)? {
        if (bytes.len() + chunk.len()) as u64 > MAX_BYTES {
            return Err(INVALID_PACKAGE);
        }
        bytes.extend_from_slice(&chunk);
        if let Some(total) = length.filter(|_| last.elapsed() >= Duration::from_millis(100)) {
            let _ = progress.send((bytes.len() as u64 * 100 / total).min(99) as u8);
            last = Instant::now();
        }
    }
    let _ = progress.send(100);
    tauri::async_runtime::spawn_blocking(move || {
        update.verify(&bytes).map_err(|_| INVALID_PACKAGE)?;
        // Retain a verified package for this session without keeping an AppImage in RAM.
        let mut file = tempfile::tempfile().map_err(|_| "无法创建更新临时文件。")?;
        file.write_all(&bytes)
            .map_err(|_| "无法保存更新包，请检查磁盘空间。")?;
        Ok(Package { update, file })
    })
    .await
    .map_err(|_| DOWNLOAD_FAILED)?
}

#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
    version: String,
    request_id: u32,
    progress: Channel<u8>,
) -> Result<(), &'static str> {
    let (task, abort) = abortable(fetch_update(app, &version, progress));
    {
        let mut stage = state.0.lock().unwrap();
        match &*stage {
            Stage::Ready(package) if package.update.version == version => return Ok(()),
            Stage::Downloading(..) | Stage::Installing => return Err("已有更新任务在进行中。"),
            _ => *stage = Stage::Downloading(request_id, abort),
        }
    }
    let result = task.await.map_err(|_| "下载已取消。")?;
    let mut stage = state.0.lock().unwrap();
    if !matches!(*stage, Stage::Downloading(id, _) if id == request_id) {
        return Err("下载已取消。");
    }
    *stage = Stage::Idle;
    let package = result?;
    *stage = Stage::Ready(Box::new(package));
    Ok(())
}

#[tauri::command]
pub fn cancel_update(state: State<'_, UpdateState>, request_id: u32) {
    let mut stage = state.0.lock().unwrap();
    if let Stage::Downloading(id, abort) = &*stage {
        if *id == request_id {
            abort.abort();
            *stage = Stage::Idle;
        }
    }
}

fn install(mut package: Package) -> Result<(), &'static str> {
    let mut bytes = Vec::new();
    package.file.rewind().map_err(|_| NOT_READY)?;
    package
        .file
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| NOT_READY)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(INVALID_PACKAGE);
    }
    let update = package.update;
    #[cfg(windows)]
    {
        if windows::target()?.0 != update.target {
            return Err(UNSUPPORTED);
        }
        windows::ensure_only_window()?;
        if update.target == windows::PORTABLE {
            update.verify(&bytes).map_err(|_| INVALID_PACKAGE)?;
            return windows::replace_portable(&bytes).map_err(|_| INSTALL_FAILED);
        }
    }
    // Tauri verifies these exact bytes again before invoking the platform installer.
    update.install(&bytes).map_err(|_| INSTALL_FAILED)
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
    version: String,
) -> Result<(), &'static str> {
    let package = {
        let mut stage = state.0.lock().unwrap();
        if !matches!(&*stage, Stage::Ready(package) if package.update.version == version) {
            return Err(NOT_READY);
        }
        let Stage::Ready(package) = std::mem::replace(&mut *stage, Stage::Installing) else {
            unreachable!()
        };
        package
    };
    let result = tauri::async_runtime::spawn_blocking(move || install(*package))
        .await
        .unwrap_or(Err(INSTALL_FAILED));
    if result.is_ok() {
        // The NSIS updater exits internally and relaunches with /R.
        app.request_restart();
    } else {
        *state.0.lock().unwrap() = Stage::Idle;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pins_download_redirects_to_github_release_hosts() {
        for url in [
            "https://github.com/Blackn-L/Lullquill/releases/download/v1.0.0/latest.json",
            "https://release-assets.githubusercontent.com/github-production-release-asset/file",
            "https://objects.githubusercontent.com/file",
        ] {
            assert!(github_redirect(&Url::parse(url).unwrap()));
        }
        for url in [
            "http://release-assets.githubusercontent.com/file",
            "https://github.com/other/project/releases/download/v1.0.0/latest.json",
            "https://github.com/Blackn-L/Lullquill/releases/download/../../private/file",
            "https://github.com@objects.githubusercontent.com/file",
            "https://release-assets.githubusercontent.com.example.com/file",
            "https://localhost/file",
        ] {
            assert!(!github_redirect(&Url::parse(url).unwrap()));
        }
    }

    #[test]
    fn requires_the_confirmed_version_platform_and_signed_filename() {
        let suffix = "macos-aarch64.app.tar.gz";
        let name = format!("Lullquill_0.1.10_{suffix}");
        let url = Url::parse(&format!(
            "https://github.com/Blackn-L/Lullquill/releases/download/v0.1.10/{name}"
        ))
        .unwrap();
        // Only exercise the metadata gate. Update::verify authenticates the bytes.
        let signature = STANDARD.encode(format!(
            "untrusted comment: test\nplaceholder\ntrusted comment: timestamp:0\tfile:{name}\tversion:0.1.10\n"
        ));
        assert_eq!(validate_asset("0.1.10", suffix, &url, &signature), Ok(()));
        assert!(validate_asset("0.1.9", suffix, &url, &signature).is_err());
        assert!(validate_asset("0.1.10", suffix, &url, "invalid").is_err());
        let other = Url::parse(&url.as_str().replace("aarch64", "x64")).unwrap();
        assert!(validate_asset("0.1.10", "macos-x64.app.tar.gz", &other, &signature).is_err());
        let mut changed = url;
        changed.set_query(Some("external=1"));
        assert!(validate_asset("0.1.10", suffix, &changed, &signature).is_err());
    }

    #[test]
    fn compares_release_versions_numerically() {
        let location = format!("https://github.com{TAG_PATH}0.1.10");
        for current in ["0.1.9", "0.1.10-beta.1"] {
            assert_eq!(
                available_release(current, 302, &location),
                Ok(Some("0.1.10".into()))
            );
        }
        for current in ["0.1.10", "0.1.10+local", "0.2.0", "1.0.0"] {
            assert_eq!(available_release(current, 302, &location), Ok(None));
        }
        assert_eq!(
            available_release("0.9.9", 307, &format!("{TAG_PATH}1.0.0")),
            Ok(Some("1.0.0".into()))
        );
    }

    #[test]
    fn rejects_unexpected_responses_and_non_release_tags() {
        for status in [200, 304, 403, 404, 500] {
            assert!(available_release("0.1.6", status, &format!("{TAG_PATH}1.0.0")).is_err());
        }
        for tag in [
            "",
            "2.0",
            "02.1.0",
            "1.0.0-rc.1",
            "1.0.0+dev",
            "1.0.0?q",
            "1.0.0/path",
        ] {
            assert!(available_release("0.1.6", 302, &format!("{TAG_PATH}{tag}")).is_err());
        }
        for url in [
            "https://github.com.example.org/Blackn-L/Lullquill/releases/tag/v1.0.0",
            "https://github.com/Other/Lullquill/releases/tag/v1.0.0",
            "http://github.com/Blackn-L/Lullquill/releases/tag/v1.0.0",
            "//example.org/Blackn-L/Lullquill/releases/tag/v1.0.0",
        ] {
            assert!(available_release("0.1.6", 302, url).is_err());
        }
    }
}
