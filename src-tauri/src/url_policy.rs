//! 外部链接白名单校验。
//!
//! 只允许 `http://`、`https://`、`mailto:` 三种链接交给系统默认程序打开；
//! 其余（`file:`、`javascript:`、`ms-msdt:`、本地路径、无协议文本等）一律拒绝并返回中文错误。

use url::Url;

/// 校验外部链接。通过时返回去除首尾空白后的原始地址，失败时返回面向用户的中文错误。
pub fn validate_external_url(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("链接地址为空，无法打开。".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("链接地址包含无效字符，无法打开。".to_string());
    }

    let lower = trimmed.to_ascii_lowercase();
    let is_http_prefix = lower.starts_with("http://") || lower.starts_with("https://");
    let is_mailto_prefix = lower.starts_with("mailto:");

    // 先做字面前缀检查：`http:example.com`、`http:/example.com` 这类缺少 `//` 的写法不视为合法链接。
    if !is_http_prefix && !is_mailto_prefix {
        if lower.starts_with("http:") || lower.starts_with("https:") || lower.starts_with("mailto")
        {
            return Err(
                "无法打开链接：仅支持以 http://、https:// 或 mailto: 开头的链接。".to_string(),
            );
        }
        return Err("无法打开此类链接：仅支持 http://、https:// 和 mailto: 链接。".to_string());
    }

    let parsed =
        Url::parse(trimmed).map_err(|_| "无法打开链接：链接地址格式不正确。".to_string())?;

    match parsed.scheme() {
        "http" | "https" => {
            if !is_http_prefix {
                return Err(
                    "无法打开链接：仅支持以 http://、https:// 或 mailto: 开头的链接。".to_string(),
                );
            }
            match parsed.host_str() {
                Some(host) if !host.is_empty() => Ok(trimmed.to_string()),
                _ => Err("无法打开链接：链接地址缺少有效的网站域名。".to_string()),
            }
        }
        "mailto" => {
            if !is_mailto_prefix {
                return Err(
                    "无法打开链接：仅支持以 http://、https:// 或 mailto: 开头的链接。".to_string(),
                );
            }
            let target = &trimmed["mailto:".len()..];
            if target.trim().is_empty() {
                return Err("无法打开链接：邮件地址为空。".to_string());
            }
            // `mailto:/xxx`、`mailto://xxx` 这类写法不是有效的邮件地址，拒绝。
            if target.starts_with('/') || target.starts_with('\\') {
                return Err("无法打开链接：邮件地址格式不正确。".to_string());
            }
            Ok(trimmed.to_string())
        }
        _ => Err("无法打开此类链接：仅支持 http://、https:// 和 mailto: 链接。".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_http_and_https() {
        for url in [
            "https://github.com",
            "http://example.com",
            "https://example.com/path/to/page?x=1&y=2#section",
            "http://127.0.0.1:8080/health",
            "https://例子.测试/路径",
            "HTTPS://EXAMPLE.COM/Path",
            "Http://example.com",
        ] {
            assert_eq!(
                validate_external_url(url),
                Ok(url.to_string()),
                "应允许 {url}"
            );
        }
    }

    #[test]
    fn allows_mailto() {
        for url in [
            "mailto:someone@example.com",
            "mailto:someone@example.com?subject=Hello%20World",
            "MAILTO:someone@example.com",
            "mailto:someone@example.com?subject=你好",
        ] {
            assert_eq!(
                validate_external_url(url),
                Ok(url.to_string()),
                "应允许 {url}"
            );
        }
    }

    #[test]
    fn trims_surrounding_whitespace() {
        assert_eq!(
            validate_external_url("  https://example.com/a  "),
            Ok("https://example.com/a".to_string())
        );
        assert_eq!(
            validate_external_url("\nmailto:someone@example.com\t"),
            Ok("mailto:someone@example.com".to_string())
        );
    }

    #[test]
    fn rejects_empty_input() {
        for input in ["", "   ", "\t\n"] {
            let err = validate_external_url(input).unwrap_err();
            assert!(err.contains("为空"), "错误信息应为中文并说明为空：{err}");
        }
    }

    #[test]
    fn rejects_dangerous_or_unsupported_schemes() {
        for url in [
            "javascript:alert(1)",
            "JaVaScRiPt:alert(document.domain)",
            "vbscript:msgbox(1)",
            "file:///C:/Windows/System32/calc.exe",
            "file://server/share/evil.exe",
            "data:text/html,<script>alert(1)</script>",
            "ftp://example.com/file.txt",
            "ms-msdt:/id PCWDiagnostic",
            "search-ms:query=secret",
            "shell:startup",
            "cmd:calc",
            "tel:+123456789",
            "about:blank",
            "blob:https://example.com/uuid",
            "powershell:-NoProfile",
        ] {
            let err = validate_external_url(url).unwrap_err();
            assert!(err.contains("仅支持"), "应拒绝 {url}，实际错误：{err}");
        }
    }

    #[test]
    fn rejects_local_paths_and_schemeless_text() {
        for url in [
            r"C:\Windows\System32\calc.exe",
            r"C:/Windows/System32/calc.exe",
            r"\\server\share\evil.exe",
            "example.com",
            "www.example.com",
            "//example.com/path",
            "/etc/passwd",
            "./relative/path.md",
            "#anchor",
        ] {
            assert!(validate_external_url(url).is_err(), "应拒绝 {url}");
        }
    }

    #[test]
    fn rejects_malformed_http_urls() {
        for url in [
            "http://",
            "https://",
            "http:example.com",
            "https:/example.com",
            "https:example.com",
            "http://exa mple.com",
            "https://example.com:99999",
            "http://[::1",
        ] {
            assert!(validate_external_url(url).is_err(), "应拒绝 {url}");
        }
    }

    #[test]
    fn rejects_empty_mailto_target() {
        for url in ["mailto:", "mailto:   ", "MAILTO:"] {
            let err = validate_external_url(url).unwrap_err();
            assert!(err.contains("邮件地址为空"), "实际错误：{err}");
        }
    }

    #[test]
    fn rejects_control_characters_inside_url() {
        for url in [
            "https://example.com/\nSet-Cookie: a=b",
            "https://example.com/\r\nheader",
            "https://example.com/a\tb",
            "mailto:someone@example.com\nbcc:evil@example.com",
        ] {
            let err = validate_external_url(url).unwrap_err();
            assert!(err.contains("无效字符"), "应拒绝 {url:?}，实际错误：{err}");
        }
    }

    #[test]
    fn mailto_lookalike_is_rejected() {
        assert!(validate_external_url("mailtoevil:someone@example.com").is_err());
        assert!(validate_external_url("mailto:/someone@example.com").is_err());
    }
}
