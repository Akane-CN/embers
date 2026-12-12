fn main() {
    // CKB-VM never unwinds, so the unwind tables are dropped (about 6 KB, and
    // on chain every byte of code costs one CKB of capacity).
    let dir = std::env::var("CARGO_MANIFEST_DIR").unwrap();
    println!("cargo:rustc-link-arg-bins=-T{dir}/discard.ld");
    println!("cargo:rerun-if-changed=discard.ld");
}
