import fs from 'node:fs';
import zlib from 'node:zlib';
import * as esbuild from 'esbuild';

fs.mkdirSync('dist/icons', { recursive: true });

function createSolidPng(size, r, g, b) {
  const width = size;
  const height = size;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const idx = y * (width * 4 + 1) + 1 + x * 4;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }
  const compressed = zlib.deflateSync(raw);

  function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc ^= buf[i];
      for (let j = 0; j < 8; j++) {
        crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function chunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

for (const sz of [16, 48, 128]) {
  fs.writeFileSync(`dist/icons/icon${sz}.png`, createSolidPng(sz, 147, 51, 234));
}

fs.copyFileSync('public/manifest.json', 'dist/manifest.json');
fs.copyFileSync('public/sidepanel.html', 'dist/sidepanel.html');

await esbuild.build({
  entryPoints: {
    background: 'src/background/background.js',
    sidepanel: 'src/sidepanel/sidepanel.js'
  },
  bundle: true,
  format: 'esm',
  outdir: 'dist',
  minify: true
});

await esbuild.build({
  entryPoints: {
    inject: 'src/content/page_bridge.js'
  },
  bundle: true,
  format: 'iife',
  outdir: 'dist',
  minify: true
});

console.log('Ghost-QA built successfully -> dist/');