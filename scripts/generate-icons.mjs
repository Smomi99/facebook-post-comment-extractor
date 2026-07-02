// Generates simple solid-accent PNG icons (16/48/128) for the extension.
// Pure Node (zlib) so there are no external dependencies. Run: npm run icons
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(__dirname, '../src/assets');
mkdirSync(outDir, { recursive: true });

// Accent color (matches popup --accent) with a subtle darker border.
const FG = [79, 140, 255, 255];
const BG = [24, 27, 33, 255];

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (~c) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makePng(size) {
  const bytesPerPixel = 4;
  const stride = size * bytesPerPixel;
  const raw = Buffer.alloc((stride + 1) * size);
  const pad = Math.max(1, Math.round(size * 0.12));
  const barW = Math.max(1, Math.round(size * 0.16));
  const gap = Math.max(1, Math.round(size * 0.08));
  // Three ascending "bars" to evoke a chart, on a dark rounded field.
  const bars = [
    { x: pad, h: 0.45 },
    { x: pad + barW + gap, h: 0.68 },
    { x: pad + 2 * (barW + gap), h: 0.9 },
  ];
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter type: none
    for (let x = 0; x < size; x++) {
      let col = BG;
      for (const b of bars) {
        const top = Math.round(size * (1 - b.h)) - pad;
        if (x >= b.x && x < b.x + barW && y >= top && y < size - pad) {
          col = FG;
          break;
        }
      }
      const o = y * (stride + 1) + 1 + x * bytesPerPixel;
      raw[o] = col[0];
      raw[o + 1] = col[1];
      raw[o + 2] = col[2];
      raw[o + 3] = col[3];
    }
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const idat = deflateSync(raw);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [16, 48, 128]) {
  const file = resolve(outDir, `icon${size}.png`);
  writeFileSync(file, makePng(size));
  console.log('wrote', file);
}
