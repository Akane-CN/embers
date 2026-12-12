// Joins demo recordings into one MP4. Each recording comes with its caption timeline
// (<name>.marks.json, written by game/tests/e2e/fiber-ui.cjs with DEMO=1): every caption
// starts a segment and says how much to speed it up, so waits for blocks are shown fast
// and the moments that matter at normal speed.
//
//   node scripts/fiber/stitch.mjs out.mp4 videos/fiber-B videos/fiber-A videos/fiber-refund
//   node scripts/fiber/stitch.mjs out.mp4 videos/explainer.webm      (a plain recording: converted as is)
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [out, ...inputs] = process.argv.slice(2);
if (!out || inputs.length === 0) throw new Error("usage: stitch.mjs out.mp4 <recording>…");
const work = mkdtempSync(join(tmpdir(), "stitch-"));
const parts = [];
const encode = (src, start, end, speed, dst) =>
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error",
    ...(start !== undefined ? ["-ss", String(start)] : []),
    ...(end !== undefined ? ["-to", String(end)] : []),
    "-i", src,
    "-vf", `setpts=(PTS-STARTPTS)/${speed},fps=30,scale=${process.env.STITCH_SIZE ?? "1280:720"},format=yuv420p`,
    "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", dst,
  ]);

for (const input of inputs) {
  const webm = /\.(webm|mp4)$/.test(input) ? input : `${input}.webm`;
  const marksPath = input.replace(/\.(webm|mp4)$/, "") + ".marks.json";
  if (!existsSync(marksPath)) {
    const dst = join(work, `p${parts.length}.mp4`);
    encode(webm, undefined, undefined, 1, dst);
    parts.push(dst);
    continue;
  }
  const marks = JSON.parse(readFileSync(marksPath, "utf8"));
  // Before the first caption: the page loading and the wallet connecting.
  const segments = [{ start: 0, end: marks[0].t, speed: 8 }];
  for (let i = 0; i < marks.length - 1; i++) segments.push({ start: marks[i].t, end: marks[i + 1].t, speed: marks[i].speed });
  for (const s of segments) {
    if (s.end - s.start < 0.2) continue;
    const dst = join(work, `p${parts.length}.mp4`);
    encode(webm, s.start, s.end, s.speed, dst);
    parts.push(dst);
  }
}
writeFileSync(join(work, "list.txt"), parts.map((p) => `file '${p}'`).join("\n"));
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(work, "list.txt"), "-c", "copy", "-movflags", "+faststart", out]);
const seconds = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).toString());
console.log(`${out}: ${seconds.toFixed(1)} s from ${parts.length} segments`);
rmSync(work, { recursive: true, force: true });
