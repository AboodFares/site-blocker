// Generates icons/icon16.png, icon48.png, icon128.png using only Node built-ins.
// Run with: node create-icons.js
'use strict';

const fs   = require('fs');
const path = require('path');
const zlib = require('zlib');

// ─── CRC-32 ──────────────────────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c;
  }
  return t;
})();

function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const lenBuf    = Buffer.alloc(4);
  const crcBuf    = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([lenBuf, typeBytes, data, crcBuf]);
}

// ─── PNG encoder ─────────────────────────────────────────────────────────────
function makePNG(size, pixelFn) {
  // Raw scanlines: filter byte (0 = None) + RGBA per pixel
  const raw = Buffer.alloc(size * (1 + size * 4));
  let offset = 0;
  for (let y = 0; y < size; y++) {
    raw[offset++] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixelFn(x, y, size);
      raw[offset++] = r; raw[offset++] = g; raw[offset++] = b; raw[offset++] = a;
    }
  }

  const IHDR = Buffer.alloc(13);
  IHDR.writeUInt32BE(size, 0);
  IHDR.writeUInt32BE(size, 4);
  IHDR[8]  = 8; // bit depth
  IHDR[9]  = 6; // RGBA
  IHDR[10] = IHDR[11] = IHDR[12] = 0;

  const sig       = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const IDAT_data = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    sig,
    chunk('IHDR', IHDR),
    chunk('IDAT', IDAT_data),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ─── Icon design ─────────────────────────────────────────────────────────────
// Purple/indigo circle with a clock face drawn inside.
function drawIcon(x, y, size) {
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const outerR = cx * 0.96;
  const innerR = cx * 0.72;
  const dx = x - cx, dy = y - cy;
  const dist = Math.sqrt(dx * dx + dy * dy);

  // Transparent outside outer circle
  if (dist > outerR) return [0, 0, 0, 0];

  // Gradient background: indigo → violet
  const t = dist / outerR;
  const r = Math.round(99  + (139 - 99)  * t); // #6366f1 → #8b5cf6
  const g = Math.round(102 + (92  - 102) * t);
  const b = Math.round(241 + (246 - 241) * t);

  // Rim (anti-aliased): slightly lighter ring around edge
  const rimBlend = Math.max(0, (dist - outerR * 0.88) / (outerR * 0.12));

  // Clock face white circle (inner disk)
  if (dist <= innerR) {
    const alpha = Math.min(1, (innerR - dist + 1));
    const faceR = Math.round(15 + (r - 15) * (1 - alpha));
    const faceG = Math.round(15 + (g - 15) * (1 - alpha));
    const faceB = Math.round(30 + (b - 30) * (1 - alpha));
    return [faceR, faceG, faceB, 255];
  }

  // Clock hands (simple: hour hand and minute hand drawn as thin lines)
  // Hour hand: pointing to ~10 o'clock (angle ≈ -60° from 12, i.e. -π/3)
  // Minute hand: pointing to ~2 o'clock (angle ≈ 60°, i.e. π/3)
  if (dist <= innerR * 1.05) {
    const handWidth = Math.max(1, size * 0.04);
    const hr = cx * 0.38;
    const mr = cx * 0.60;

    // Hour hand direction: 10 o'clock ≈ angle -120° from east = 150° from east
    const hAngle = -Math.PI / 2 - Math.PI / 3; // pointing upper-left
    const hPerpX = -Math.sin(hAngle), hPerpY = Math.cos(hAngle);
    const hDotAxis  = dx * Math.cos(hAngle) + dy * Math.sin(hAngle);
    const hDotPerp  = Math.abs(dx * hPerpX  + dy * hPerpY);
    const onHour = hDotAxis >= 0 && hDotAxis <= hr && hDotPerp <= handWidth;

    // Minute hand: 2 o'clock ≈ 60° from top = -90° + 60° = -30° from east
    const mAngle = -Math.PI / 2 + Math.PI / 3;
    const mPerpX = -Math.sin(mAngle), mPerpY = Math.cos(mAngle);
    const mDotAxis = dx * Math.cos(mAngle) + dy * Math.sin(mAngle);
    const mDotPerp = Math.abs(dx * mPerpX  + dy * mPerpY);
    const onMinute = mDotAxis >= 0 && mDotAxis <= mr && mDotPerp <= handWidth;

    if (onHour || onMinute) {
      // White hand
      const blend = Math.min(1, (innerR * 1.05 - dist) / (innerR * 0.1));
      const wr = Math.round(r + (240 - r) * blend);
      const wg = Math.round(g + (240 - g) * blend);
      const wb = Math.round(b + (240 - b) * blend);
      return [wr, wg, wb, 255];
    }
  }

  return [r, g, b, 255];
}

// ─── Generate & write ─────────────────────────────────────────────────────────
const outDir = path.join(__dirname, 'icons');
fs.mkdirSync(outDir, { recursive: true });

for (const size of [16, 48, 128]) {
  const buf  = makePNG(size, drawIcon);
  const dest = path.join(outDir, `icon${size}.png`);
  fs.writeFileSync(dest, buf);
  console.log(`✓  icons/icon${size}.png  (${buf.length} bytes)`);
}
console.log('Done!');
