// rr6-nx-installer (2026-11-21): wasm/mpeg1 (FFmpeg 4.4's MPEG-1 decoder) fed as lib/sfdh.js feeds it, against
// ffmpeg's own decode of the movie: every picture out, in display order, and how close (PSNR every 30th).
//   node test/mpeg1_node.mjs MOVIE.sfd [ffmpeg]
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import createMpeg1Module from '../wasm/mpeg1.mjs';
import { demux, pictures, __test } from '../lib/sfdh.js';

const [src, ffmpeg = 'ffmpeg'] = process.argv.slice(2);
const d = new Uint8Array(readFileSync(src));
const { es } = demux(d);
const pics = pictures(es);
const { width, height } = __test.sequenceSize(es);
const m = await createMpeg1Module();
if (m._mpeg1_open(width, height) < 0) throw new Error('open failed');
const fb = width * height * 3 / 2;
const input = m._mpeg1_malloc(4 << 20);
const out = [];
let shown = 0;
const take = () => { const p = m._mpeg1_picture(); if (shown++ % 30 === 0) out.push(m.HEAPU8.slice(p, p + fb)); };
const t0 = performance.now();
for (let k = 0; k < pics.length; k++) {
  const a = k ? pics[k - 1].end : 0, b = pics[k].end;
  m.HEAPU8.set(es.subarray(a, b), input);
  const r = m._mpeg1_decode(input, b - a);
  if (r < 0) throw new Error(`picture ${k}: ${r}`);
  if (r === 1) take();
}
while (m._mpeg1_decode(input, 0) === 1) take();
const s = (performance.now() - t0) / 1000;
console.log(`${pics.length} pictures in, ${shown} out, ${width}x${height}, ${(shown / s).toFixed(0)} pictures/s`);

const ref = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', src, '-map', '0:v:0', '-fps_mode', 'passthrough',
                               '-vf', 'select=not(mod(n\\,30))', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-'], { maxBuffer: 2 ** 31 }).stdout;
const n = Math.min(out.length, Math.floor(ref.length / fb));
let worst = 99, sum = 0, cnt = 0;
for (let i = 0; i < n; i++) {
  let e = 0;
  const r = ref.subarray(i * fb, (i + 1) * fb), g = out[i];
  for (let j = 0; j < fb; j++) { const x = r[j] - g[j]; e += x * x; }
  const p = e === 0 ? 99 : 10 * Math.log10(255 * 255 / (e / fb));
  worst = Math.min(worst, p); sum += p; cnt++;
}
console.log(`ffmpeg's decode: ${ref.length / fb} pictures compared; PSNR every 30th: mean ${(sum / cnt).toFixed(1)} dB, min ${worst.toFixed(1)} dB`);
