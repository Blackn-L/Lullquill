//! Check only the redirect for this project's latest public release.
//! No document data, credentials or version identifiers are sent to GitHub.

use reqwest::{header::LOCATION, redirect::Policy, Client};
use semver::Version;
use std::time::Duration;

const LATEST: &str = "https://github.com/Blackn-L/Lullquill/releases/latest";
const TAG_PATH: &str = "/Blackn-L/Lullquill/releases/tag/v";
const INVALID_RELEASE: &str = "无法确认最新正式版，请稍后重试。";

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

#[cfg(test)]
mod tests {
    use super::*;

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
