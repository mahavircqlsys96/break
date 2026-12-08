const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function createBadgePng(seedStr) {
  const size = 64;
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = ((hash << 5) - hash + seedStr.charCodeAt(i)) | 0;
  }
  const palette = [
    [91, 75, 138],
    [194, 109, 82],
    [46, 125, 91],
    [184, 116, 15],
    [61, 107, 153],
  ];
  const [r, g, b] = palette[Math.abs(hash) % palette.length];
  const rows = [];
  const center = (size - 1) / 2;

  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    row[0] = 0;
    for (let x = 0; x < size; x++) {
      const dx = x - center;
      const dy = y - center;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const offset = 1 + x * 4;
      if (dist <= 28) {
        if (dist <= 11) {
          row[offset] = 250;
          row[offset + 1] = 247;
          row[offset + 2] = 242;
          row[offset + 3] = 255;
        } else {
          row[offset] = r;
          row[offset + 1] = g;
          row[offset + 2] = b;
          row[offset + 3] = 255;
        }
      }
    }
    rows.push(row);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Ensures every relative catalog icon/image path in DB exists as a valid PNG under public/images/.
 */
async function ensureCatalogAssets(db) {
  try {
    const [pts, ams, ans] = await Promise.all([
      db.propertyTypes.findAll({ attributes: ['icon'], raw: true }),
      db.amenities.findAll({ attributes: ['icon'], raw: true }),
      db.friendlyAnimals.findAll({ attributes: ['image'], raw: true }),
    ]);

    const relPaths = new Set();
    for (const x of [...pts, ...ams]) {
      if (x.icon && /\.(png|jpe?g|webp)$/i.test(x.icon) && !/^https?:\/\//i.test(x.icon)) {
        relPaths.add(x.icon);
      }
    }
    for (const x of ans) {
      if (x.image && /\.(png|jpe?g|webp)$/i.test(x.image) && !/^https?:\/\//i.test(x.image)) {
        relPaths.add(x.image);
      }
    }

    const baseImagesDir = path.join(__dirname, '..', 'public', 'images');
    for (const rel of relPaths) {
      const cleanRel = String(rel).replace(/^\/+/, '').replace(/^images\//, '');
      const fullPath = path.join(baseImagesDir, cleanRel);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      if (!fs.existsSync(fullPath)) {
        fs.writeFileSync(fullPath, createBadgePng(cleanRel));
      }
    }
  } catch (err) {
    console.error('[ensureCatalogAssets] skipped:', err.message);
  }
}

module.exports = ensureCatalogAssets;
