// Copies the engine build and the art outputs into public/.
//
// The engine (public/embers.wasm) is committed, so the UI runs with Node alone.
// When a fresh build exists in ../engine/target, it replaces the committed one:
//   (cd ../engine && cargo build -p embers-wasm --release --target wasm32-unknown-unknown)
// After changing the engine, build it, run `npm run sync` and commit public/embers.wasm.
//
// It also writes src/generated/defs.json: what every page, seal and warden does, read from the engine's
// `emb_defs()` (engine/crates/embers-core/src/defs.rs). The page's rule text is generated from it (src/ruletext.ts),
// so a rules change reaches the text with no hand edit. Commit it with the wasm; tests/skin.test.ts checks that
// the two agree.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const pub = join(root, "public");
const wasm = join(root, "../engine/target/wasm32-unknown-unknown/release/embers_wasm.wasm");
const art = join(root, "../art/out");

mkdirSync(join(pub, "bg"), { recursive: true });
if (existsSync(wasm)) {
  copyFileSync(wasm, join(pub, "embers.wasm"));
  console.log("engine: fresh build from ../engine/target");
} else if (existsSync(join(pub, "embers.wasm"))) {
  console.log("engine: the committed public/embers.wasm (no local Rust build)");
} else {
  console.error("no engine: build it with (cd ../engine && cargo build -p embers-wasm --release --target wasm32-unknown-unknown)");
  process.exit(1);
}
// What every page, seal and warden does, from the engine (engine/crates/embers-wasm, the native `embers-defs` tool):
// the page's rule text is generated from it. Without a Rust toolchain the committed file is used; the engine's own
// test (cargo test -p embers-wasm) fails while it is out of date.
{
  const out = join(root, "src/generated/defs.json");
  let json;
  try {
    json = execFileSync("cargo", ["run", "-q", "-p", "embers-wasm", "--bin", "embers-defs"], { cwd: join(root, "../engine"), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    console.log("defs: no Rust toolchain here; the committed src/generated/defs.json is used");
  }
  if (json) {
    const text = JSON.stringify(JSON.parse(json), null, 2) + "\n";
    mkdirSync(dirname(out), { recursive: true });
    if (!existsSync(out) || readFileSync(out, "utf8") !== text) {
      writeFileSync(out, text);
      console.log("defs: wrote src/generated/defs.json from the engine");
    }
  }
}
copyFileSync(join(art, "atlas.png"), join(pub, "atlas.png"));
copyFileSync(join(art, "atlas.json"), join(pub, "atlas.json"));
for (const f of readdirSync(join(art, "assets/backgrounds"))) copyFileSync(join(art, "assets/backgrounds", f), join(pub, "bg", f));
console.log("synced engine and art into public/");
