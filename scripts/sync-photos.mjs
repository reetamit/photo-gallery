import fs from 'node:fs';
import path from 'node:path';

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);

export function titleFromFilename(filename) {
  return (
    filename
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase()) || 'Untitled Photo'
  );
}

/**
 * Minimal pure-Node image dimension reader for PNG, GIF, JPEG, and WebP.
 */
export function readImageDimensionsFromBuffer(buf) {
  if (!buf || buf.length < 12) return { width: 1200, height: 800 };

  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }

  // GIF
  if (buf.subarray(0, 3).toString('ascii') === 'GIF' && buf.length >= 10) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }

  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      const len = buf.readUInt16BE(offset + 2);
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        return {
          height: buf.readUInt16BE(offset + 5),
          width: buf.readUInt16BE(offset + 7),
        };
      }
      if (len < 2) break;
      offset += 2 + len;
    }
  }

  // WebP (VP8 / VP8L / VP8X)
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP' &&
    buf.length >= 30
  ) {
    const chunk = buf.subarray(12, 16).toString('ascii');
    if (chunk === 'VP8X') {
      const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width: w, height: h };
    }
    if (chunk === 'VP8 ' && buf.length >= 30) {
      return {
        width: buf.readUInt16LE(26) & 0x3fff,
        height: buf.readUInt16LE(28) & 0x3fff,
      };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      return {
        width: 1 + (((b1 & 0x3f) << 8) | b0),
        height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
      };
    }
  }

  return { width: 1200, height: 800 };
}

export function syncPhotosDirectory(rootDir = process.cwd()) {
  const photosDir = path.join(rootDir, 'photos');
  const manifestPath = path.join(rootDir, 'photos.json');

  let manifest = {
    title: 'Still & Light',
    subtitle: 'Curated Light & Moments',
    photos: [],
  };

  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      manifest = {
        title: parsed.title || 'Still & Light',
        subtitle: parsed.subtitle || 'Curated Light & Moments',
        photos: Array.isArray(parsed.photos) ? parsed.photos : [],
      };
    } catch {
      // Keep default manifest if invalid JSON
    }
  }

  if (!fs.existsSync(photosDir)) {
    fs.mkdirSync(photosDir, { recursive: true });
  }

  const files = fs
    .readdirSync(photosDir)
    .filter((f) => IMAGE_EXTENSIONS.has(path.extname(f).toLowerCase()))
    .sort();

  const existingBySrc = new Map();
  for (const photo of manifest.photos) {
    if (photo.src) {
      existingBySrc.set(photo.src.replace(/^\.\//, ''), photo);
    }
  }

  const nextPhotos = [...manifest.photos];
  let addedCount = 0;

  for (const file of files) {
    const relPath = `photos/${file}`;
    if (existingBySrc.has(relPath)) continue;

    const fullPath = path.join(photosDir, file);
    const buf = fs.readFileSync(fullPath);
    const dims = readImageDimensionsFromBuffer(buf);
    const stat = fs.statSync(fullPath);
    const date = stat.mtime.toISOString().slice(0, 10);

    nextPhotos.unshift({
      id: `photo-${file.replace(/[^a-z0-9]/gi, '-').toLowerCase()}`,
      src: `./${relPath}`,
      title: titleFromFilename(file),
      caption: '',
      tags: ['Unsorted'],
      date,
      location: '',
      camera: '',
      settings: '',
      width: dims.width,
      height: dims.height,
    });
    addedCount += 1;
  }

  manifest.photos = nextPhotos;
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { addedCount, totalCount: manifest.photos.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { addedCount, totalCount } = syncPhotosDirectory();
  console.log(`Synced photos.json: ${addedCount} new photo(s) added, ${totalCount} total.`);
}
