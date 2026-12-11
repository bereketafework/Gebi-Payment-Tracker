#!/usr/bin/env node
/**
 * Generates the PWA icons in public/ without any image dependencies: the SVG icon is written as-is
 * and the PNG sizes are rasterized from the same geometry with signed-distance anti-aliasing and a
 * tiny PNG encoder (zlib from Node). Run with `npm run icons`; the output is committed.
 *
 * Design: teal rounded square, white ring with a check mark ("payment verified").
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const iconsDir = join(root, 'icons');
mkdirSync(iconsDir, { recursive: true });

const BG_TOP = [0x14, 0x9a, 0x8c]; // #149a8c
const BG_BOTTOM = [0x0f, 0x5f, 0x58]; // #0f5f58
const WHITE = [255, 255, 255];

// Geometry in unit coordinates (0..1).
const RING = { cx: 0.5, cy: 0.5, r: 0.29, w: 0.055 };
const CHECK = [
  [0.375, 0.51],
  [0.465, 0.6],
  [0.635, 0.425],
];
const CHECK_W = 0.075;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Gebi">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#149a8c"/>
      <stop offset="1" stop-color="#0f5f58"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#g)"/>
  <circle cx="256" cy="256" r="${RING.r * 512}" fill="none" stroke="#fff" stroke-width="${RING.w * 512}"/>
  <polyline points="${CHECK.map(([x, y]) => `${x * 512},${y * 512}`).join(' ')}" fill="none" stroke="#fff" stroke-width="${CHECK_W * 512}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;

// ---- signed distance helpers -------------------------------------------------------------------
function sdRoundRect(x, y, half, radius) {
  const qx = Math.abs(x - 0.5) - half + radius;
  const qy = Math.abs(y - 0.5) - half + radius;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - radius;
}

function sdSegment(px, py, [ax, ay], [bx, by]) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.min(Math.max((pax * bax + pay * bay) / (bax * bax + bay * bay), 0), 1);
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function glyphDistance(x, y, scale) {
  // Scale the glyph around the center (maskable icons keep it inside the 80% safe zone).
  const ux = 0.5 + (x - 0.5) / scale;
  const uy = 0.5 + (y - 0.5) / scale;
  const ring = Math.abs(Math.hypot(ux - RING.cx, uy - RING.cy) - RING.r) - RING.w / 2;
  let check = Infinity;
  for (let i = 0; i < CHECK.length - 1; i++) check = Math.min(check, sdSegment(ux, uy, CHECK[i], CHECK[i + 1]) - CHECK_W / 2);
  return Math.min(ring, check) * scale;
}

const coverage = (d, size) => Math.min(Math.max(0.5 - d * size, 0), 1);

/**
 * @param {number} size
 * @param {{ shape: 'rounded' | 'square' | 'none', glyphScale?: number }} opts
 */
function render(size, { shape, glyphScale = 1 }) {
  const px = Buffer.alloc(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (i + 0.5) / size;
      const y = (j + 0.5) / size;
      const t = y;
      const bg = BG_TOP.map((c, k) => c + (BG_BOTTOM[k] - c) * t);
      let bgA = 0;
      if (shape === 'square') bgA = 1;
      else if (shape === 'rounded') bgA = coverage(sdRoundRect(x, y, 0.5, 0.21875), size);
      const gA = coverage(glyphDistance(x, y, glyphScale), size);
      // Composite white glyph over background.
      const outA = gA + bgA * (1 - gA);
      const o = (j * size + i) * 4;
      for (let k = 0; k < 3; k++) {
        const c = outA === 0 ? 0 : (WHITE[k] * gA + bg[k] * bgA * (1 - gA)) / outA;
        px[o + k] = Math.round(c);
      }
      px[o + 3] = Math.round(outA * 255);
    }
  }
  return encodePng(size, size, px);
}

// ---- minimal PNG encoder (RGBA8, no interlace) -------------------------------------------------
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- outputs -----------------------------------------------------------------------------------
const outputs = [
  ['icons/icon-192.png', () => render(192, { shape: 'rounded' })],
  ['icons/icon-512.png', () => render(512, { shape: 'rounded' })],
  // Maskable: full bleed, glyph inside the 80% safe zone.
  ['icons/maskable-512.png', () => render(512, { shape: 'square', glyphScale: 0.78 })],
  // iOS rounds the corners itself and dislikes transparency.
  ['icons/apple-touch-icon.png', () => render(180, { shape: 'square', glyphScale: 0.9 })],
  // Android notification badge: monochrome alpha mask.
  ['icons/badge-72.png', () => render(72, { shape: 'none', glyphScale: 1.25 })],
];

writeFileSync(join(iconsDir, 'icon.svg'), svg);
writeFileSync(join(root, 'favicon.svg'), svg);
for (const [file, make] of outputs) {
  const buf = make();
  writeFileSync(join(root, file), buf);
  console.log(`${file.padEnd(28)} ${buf.length.toLocaleString()} bytes`);
}
console.log('icons/icon.svg, favicon.svg');
