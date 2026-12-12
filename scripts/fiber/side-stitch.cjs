// Cuts the card trade demo (game/tests/e2e/swap-ui.cjs with DEMO=1) by caption, showing
// whichever page is acting at full size.
//   node scripts/fiber/side-stitch.cjs <VIDEO_DIR> out.mp4
const { execFileSync } = require('child_process');
const fs = require('fs');
const m = require(process.argv[2] + '/swap.marks.json');
const sides = ['seller', 'seller', 'buyer', 'seller', 'buyer', 'seller', 'buyer'];
const parts = [];
for (let i = 0; i < m.length - 1; i++) {
  const src = `${process.argv[2]}/swap-${sides[i]}.webm`;
  const dst = `${process.argv[2]}/side-${i}.mp4`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(m[i].t), '-to', String(m[i + 1].t), '-i', src, '-vf', `setpts=(PTS-STARTPTS)/${m[i].speed},fps=30,scale=1280:720,format=yuv420p`, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', dst]);
  parts.push(dst);
}
fs.writeFileSync(process.argv[2] + '/side-list.txt', parts.map((p) => `file '${p}'`).join('\n'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', process.argv[2] + '/side-list.txt', '-c', 'copy', '-movflags', '+faststart', process.argv[3]]);
console.log('ok');
