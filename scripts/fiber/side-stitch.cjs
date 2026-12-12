// Cuts a two-page demo by caption, showing whichever page is acting at full size:
// the card trade (game/tests/e2e/swap-ui.cjs) or the EMB duel (fiber-duel.cjs), with DEMO=1.
//   node scripts/fiber/side-stitch.cjs <VIDEO_DIR> out.mp4                 the trade
//   node scripts/fiber/side-stitch.cjs <VIDEO_DIR> out.mp4 duel A,A,B,A,A,A,A   the duel: one page per caption
const { execFileSync } = require('child_process');
const fs = require('fs');
const prefix = process.argv[4] || 'swap';
const m = require(`${process.argv[2]}/${prefix}.marks.json`);
const sides = process.argv[5] ? process.argv[5].split(',') : ['seller', 'seller', 'buyer', 'seller', 'buyer', 'seller', 'buyer'];
const parts = [];
for (let i = 0; i < m.length - 1; i++) {
  const src = `${process.argv[2]}/${prefix}-${sides[i]}.webm`;
  const dst = `${process.argv[2]}/side-${i}.mp4`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(m[i].t), '-to', String(m[i + 1].t), '-i', src, '-vf', `setpts=(PTS-STARTPTS)/${m[i].speed},fps=30,scale=1280:720,format=yuv420p`, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', dst]);
  parts.push(dst);
}
fs.writeFileSync(process.argv[2] + '/side-list.txt', parts.map((p) => `file '${p}'`).join('\n'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', process.argv[2] + '/side-list.txt', '-c', 'copy', '-movflags', '+faststart', process.argv[3]]);
console.log('ok');
