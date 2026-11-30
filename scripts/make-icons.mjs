// Generates the app icon (PNG + ICO) without native tooling.
// Rounded square, orange→blue diagonal gradient, white lightning bolt.
// Usage: node scripts/make-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const OUT = new URL('../src-tauri/icons/', import.meta.url);
const BOLT = [[0.58, 0.12], [0.26, 0.56], [0.47, 0.56], [0.40, 0.88], [0.74, 0.42], [0.53, 0.42], [0.62, 0.12]];
const A = [255, 122, 26], B = [59, 158, 255];

function inPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function render(size) {
  const ss = 4; // supersampling
  const px = Buffer.alloc(size * size * 4);
  const r = 0.22;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let cov = 0, bolt = 0;
      for (let sy = 0; sy < ss; sy++)
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size, v = (y + (sy + 0.5) / ss) / size;
          const m = 0.04;
          const cx = Math.min(Math.max(u, m + r), 1 - m - r), cy = Math.min(Math.max(v, m + r), 1 - m - r);
          if ((u - cx) ** 2 + (v - cy) ** 2 <= r * r) {
            cov++;
            if (inPoly(u, v, BOLT)) bolt++;
          }
        }
      const n = ss * ss, t = (x + y) / (2 * size), i = (y * size + x) * 4;
      const bg = A.map((a, k) => a + (B[k] - a) * t);
      const f = cov ? bolt / cov : 0;
      for (let k = 0; k < 3; k++) px[i + k] = Math.round(bg[k] * (1 - f) + 255 * f);
      px[i + 3] = Math.round((255 * cov) / n);
    }
  return px;
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (b) => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size) {
  const px = render(size);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function ico(sizes) {
  const imgs = sizes.map(png);
  const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let off = 6 + 16 * sizes.length;
  const dir = sizes.map((s, i) => { const d = Buffer.alloc(16); d[0] = s >= 256 ? 0 : s; d[1] = s >= 256 ? 0 : s; d.writeUInt16LE(1, 4); d.writeUInt16LE(32, 6); d.writeUInt32LE(imgs[i].length, 8); d.writeUInt32LE(off, 12); off += imgs[i].length; return d; });
  return Buffer.concat([head, ...dir, ...imgs]);
}

writeFileSync(new URL('32x32.png', OUT), png(32));
writeFileSync(new URL('128x128.png', OUT), png(128));
writeFileSync(new URL('128x128@2x.png', OUT), png(256));
writeFileSync(new URL('icon.png', OUT), png(512));
writeFileSync(new URL('icon.ico', OUT), ico([16, 24, 32, 48, 64, 256]));
writeFileSync(new URL('../../public/favicon.png', OUT), png(64));
writeFileSync(new URL('../../public/icon-192.png', OUT), png(192));
writeFileSync(new URL('../../public/icon-512.png', OUT), png(512));
console.log('icons written');
