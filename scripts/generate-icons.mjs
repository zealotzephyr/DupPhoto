import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const svgIcon = `
<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#3b82f6"/>
      <stop offset="100%" stop-color="#14b8a6"/>
    </linearGradient>
    <linearGradient id="card1" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#e2e8f0"/>
    </linearGradient>
  </defs>
  <rect x="64" y="64" width="896" height="896" rx="200" fill="url(#bg)"/>
  <!-- Back photo card -->
  <g transform="translate(190, 210) rotate(-7)">
    <rect x="0" y="0" width="440" height="480" rx="44" fill="#cbd5e1" opacity="0.92"/>
    <rect x="34" y="34" width="372" height="330" rx="24" fill="#334155"/>
  </g>
  <!-- Front photo card -->
  <g transform="translate(360, 270) rotate(5)">
    <rect x="0" y="0" width="440" height="480" rx="44" fill="url(#card1)"/>
    <rect x="34" y="34" width="372" height="330" rx="24" fill="#0f172a"/>
    <circle cx="140" cy="145" r="42" fill="#facc15"/>
    <path d="M54 344 L165 210 L255 295 L320 225 L388 344 Z" fill="#14b8a6"/>
  </g>
  <!-- Check / clean badge -->
  <circle cx="755" cy="755" r="135" fill="#0f172a"/>
  <circle cx="755" cy="755" r="112" fill="#22c55e"/>
  <path d="M702 755 L740 793 L814 714" fill="none" stroke="#ffffff" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;

/**
 * Pack PNG buffers into a standard multi-size Windows .ico binary.
 */
function buildIco(pngEntries) {
  const count = pngEntries.length;
  const headerSize = 6 + count * 16;
  const totalSize = headerSize + pngEntries.reduce((s, e) => s + e.buf.length, 0);
  const out = Buffer.alloc(totalSize);

  // ICONDIR header
  out.writeUInt16LE(0, 0); // reserved
  out.writeUInt16LE(1, 2); // type 1 = ICO
  out.writeUInt16LE(count, 4);

  let dataOffset = headerSize;
  for (let i = 0; i < count; i++) {
    const { size, buf } = pngEntries[i];
    const entryOffset = 6 + i * 16;
    out.writeUInt8(size >= 256 ? 0 : size, entryOffset);
    out.writeUInt8(size >= 256 ? 0 : size, entryOffset + 1);
    out.writeUInt8(0, entryOffset + 2); // palette
    out.writeUInt8(0, entryOffset + 3); // reserved
    out.writeUInt16LE(1, entryOffset + 4); // planes
    out.writeUInt16LE(32, entryOffset + 6); // bpp
    out.writeUInt32LE(buf.length, entryOffset + 8);
    out.writeUInt32LE(dataOffset, entryOffset + 12);
    buf.copy(out, dataOffset);
    dataOffset += buf.length;
  }

  return out;
}

const buildDir = path.resolve('build');
await fsp.mkdir(buildDir, { recursive: true });

const svgBuf = Buffer.from(svgIcon);
await sharp(svgBuf).resize(1024, 1024).png().toFile(path.join(buildDir, 'icon.png'));

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const pngEntries = [];
for (const size of icoSizes) {
  const buf = await sharp(svgBuf).resize(size, size).png().toBuffer();
  pngEntries.push({ size, buf });
}
await fsp.writeFile(path.join(buildDir, 'icon.ico'), buildIco(pngEntries));
console.log('Generated build/icon.png (1024x1024) and build/icon.ico');
