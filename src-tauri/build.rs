fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/printing/macos.m");
        cc::Build::new()
            .file("src/printing/macos.m")
            .flag("-fobjc-arc")
            .flag("-fobjc-arc-exceptions")
            .compile("lullquill_printing");
        for framework in ["WebKit", "AppKit", "Foundation"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    tauri_build::build()
}
