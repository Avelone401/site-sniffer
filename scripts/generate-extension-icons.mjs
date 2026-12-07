import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ICONS_DIR = path.resolve(import.meta.dirname, '..', 'extension', 'icons');
fs.mkdirSync(ICONS_DIR, { recursive: true });

// Precompute CRC32 table for valid PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderStudioIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;

      // Rounded square mask
      const cx = Math.max(radius, Math.min(size - radius, x + 0.5));
      const cy = Math.max(radius, Math.min(size - radius, y + 0.5));
      const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (dist > radius + 0.4) {
        rgba[idx + 3] = 0;
        continue;
      }
      const edgeAlpha = dist <= radius - 0.5 ? 255 : Math.max(0, Math.min(255, Math.round((radius + 0.4 - dist) * 255)));

      // Ave monochrome studio tile (#565656 -> #484848 subtle depth)
      let r = Math.round(92 - ny * 16);
      let g = r;
      let b = r;

      // Subtle hairline border (#a8a8a8) near edge
      if (dist > radius - 1.5 && dist <= radius - 0.3) {
        r = 168;
        g = 168;
        b = 168;
      }

      // White download arrow + base tray
      const inStem = Math.abs(nx - 0.5) <= 0.085 && ny >= 0.2 && ny <= 0.58;
      const inHead =
        ny >= 0.44 &&
        ny <= 0.67 &&
        Math.abs(nx - 0.5) <= (0.67 - ny) * 1.15;
      const inTray = ny >= 0.73 && ny <= 0.82 && nx >= 0.24 && nx <= 0.76;

      if (inStem || inHead || inTray) {
        r = 255;
        g = 255;
        b = 255;
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = edgeAlpha;
    }
  }
  return encodePng(size, size, rgba);
}

for (const size of [16, 48, 128]) {
  const out = path.join(ICONS_DIR, `icon-${size}.png`);
  fs.writeFileSync(out, renderStudioIcon(size));
  console.log(`[icons] Generated ${out} (${size}x${size})`);
}
