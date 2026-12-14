//! Prints what every page, seal and warden does (embers_wasm::defs_json) for the page's build:
//! game/scripts/sync-assets.mjs writes it to game/src/generated/defs.json.
fn main() {
    println!("{}", embers_wasm::defs_json());
}
