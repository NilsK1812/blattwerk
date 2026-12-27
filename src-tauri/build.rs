fn main() {
    let mut all = tauri_build::Attributes::new();
    // The tests of the app need this description as well, or Windows does not start them; Tauri only gives it to the app itself.
    if std::env::var("CARGO_CFG_TARGET_ENV").is_ok_and(|x| x == "msvc") {
        all = all.windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        println!("cargo:rerun-if-changed=app.manifest");
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}/app.manifest", std::env::var("CARGO_MANIFEST_DIR").unwrap());
    }
    tauri_build::try_build(all).expect("the build could not be prepared");
}
