/**
 * Lightweight zero-dependency EXIF & image metadata reader.
 * Extracts basic camera, exposure, and capture date from JPEG files,
 * and measures image dimensions via browser decoding.
 */

const EXIF_TAGS = {
  0x010f: 'make',
  0x0110: 'model',
  0x0132: 'dateTime',
  0x8769: 'exifIFDPointer',
};

const EXIF_SUB_TAGS = {
  0x829a: 'exposureTime',
  0x829d: 'fNumber',
  0x8827: 'iso',
  0x9003: 'dateTimeOriginal',
  0x920a: 'focalLength',
};

function readString(view, start, length) {
  let out = '';
  for (let i = 0; i < length; i++) {
    const code = view.getUint8(start + i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out.trim();
}

function readTagValue(view, tiffStart, entryOffset, littleEndian, type, count) {
  const valueOffsetPos = entryOffset + 8;

  if (type === 2) {
    // ASCII
    const offset = count > 4 ? tiffStart + view.getUint32(valueOffsetPos, littleEndian) : valueOffsetPos;
    if (offset + count <= view.byteLength) {
      return readString(view, offset, count);
    }
    return null;
  }

  if (type === 3 && count === 1) {
    // SHORT
    return view.getUint16(valueOffsetPos, littleEndian);
  }

  if (type === 4 && count === 1) {
    // LONG
    return view.getUint32(valueOffsetPos, littleEndian);
  }

  if (type === 5 && count === 1) {
    // RATIONAL
    const offset = tiffStart + view.getUint32(valueOffsetPos, littleEndian);
    if (offset + 8 <= view.byteLength) {
      const num = view.getUint32(offset, littleEndian);
      const den = view.getUint32(offset + 4, littleEndian);
      return den ? num / den : null;
    }
  }

  return null;
}

function readIFD(view, tiffStart, dirOffset, littleEndian, tagMap) {
  const result = {};
  if (dirOffset + 2 > view.byteLength) return result;
  const entries = view.getUint16(dirOffset, littleEndian);

  for (let i = 0; i < entries; i++) {
    const entryOffset = dirOffset + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tagId = view.getUint16(entryOffset, littleEndian);
    const name = tagMap[tagId];
    if (!name) continue;
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const count = view.getUint32(entryOffset + 4, littleEndian);
    const val = readTagValue(view, tiffStart, entryOffset, littleEndian, type, count);
    if (val !== null && val !== '') {
      result[name] = val;
    }
  }
  return result;
}

/**
 * Parse EXIF metadata from a JPEG ArrayBuffer.
 * Returns null if no EXIF block is found.
 */
export function parseExifFromBuffer(buffer) {
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return null;
    }

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        // APP1
        if (offset + 8 > view.byteLength) break;
        if (readString(view, offset + 2, 4) !== 'Exif') break;

        const tiffStart = offset + 8;
        const endianMark = view.getUint16(tiffStart, false);
        const littleEndian = endianMark === 0x4949;
        if (!littleEndian && endianMark !== 0x4d4d) break;

        const firstIFDOffset = view.getUint32(tiffStart + 4, littleEndian);
        const ifd0 = readIFD(view, tiffStart, tiffStart + firstIFDOffset, littleEndian, EXIF_TAGS);

        let sub = {};
        if (ifd0.exifIFDPointer) {
          sub = readIFD(view, tiffStart, tiffStart + ifd0.exifIFDPointer, littleEndian, EXIF_SUB_TAGS);
        }

        const merged = { ...ifd0, ...sub };
        return formatExifResult(merged);
      }

      if ((marker & 0xff00) !== 0xff00) break;
      const segmentLength = view.getUint16(offset, false);
      if (segmentLength < 2) break;
      offset += segmentLength;
    }
  } catch {
    return null;
  }
  return null;
}

function formatExifDate(raw) {
  if (!raw || typeof raw !== 'string') return '';
  // Format: "YYYY:MM:DD HH:MM:SS" -> "YYYY-MM-DD"
  const match = raw.match(/^(\d{4}):(\d{2}):(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : '';
}

function formatShutter(val) {
  if (!val || val <= 0) return '';
  if (val >= 1) return `${Math.round(val * 10) / 10}s`;
  const recip = Math.round(1 / val);
  return `1/${recip}s`;
}

function formatExifResult(raw) {
  const make = raw.make || '';
  const model = raw.model || '';
  let camera = '';
  if (model) {
    camera = model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`.trim();
  } else {
    camera = make;
  }

  const parts = [];
  if (raw.focalLength) parts.push(`${Math.round(raw.focalLength)}mm`);
  if (raw.fNumber) parts.push(`f/${Math.round(raw.fNumber * 10) / 10}`);
  const shutter = formatShutter(raw.exposureTime);
  if (shutter) parts.push(shutter);
  if (raw.iso) parts.push(`ISO ${raw.iso}`);

  const date = formatExifDate(raw.dateTimeOriginal || raw.dateTime);

  if (!camera && !parts.length && !date) return null;
  return {
    camera,
    settings: parts.join(' · '),
    date,
  };
}

/**
 * Read natural dimensions of an image File or URL.
 */
export function readImageDimensions(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth || 1200, height: img.naturalHeight || 800 });
    };
    img.onerror = () => reject(new Error('Could not decode image'));
    img.src = src;
  });
}

/**
 * Clean up a filename into a human-friendly photo title.
 */
export function titleFromFilename(filename) {
  return filename
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase()) || 'Untitled Photo';
}
