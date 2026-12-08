import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { ApiError } from '../errors.js';

// declared MIME (as sent by the browser) -> canonical format
const MIME_TO_FORMAT = {
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/pjpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' };
export const CONTENT_TYPE = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const PHOTO_NAME_RE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;

function sniff(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'png';
  }
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    return 'webp';
  }
  return null;
}

const unsupported = (message = 'Podporované formáty fotografie jsou JPEG, PNG a WebP.') =>
  new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', message, { photo: message });

export function createPhotoService(config) {
  fs.mkdirSync(config.photoDir, { recursive: true });

  return {
    /**
     * Validates declared MIME, magic bytes and a full decode, then re-encodes the image
     * in the same format. Re-encoding drops EXIF metadata (e.g. GPS position from phones)
     * and applies EXIF orientation. Returns { buffer, ext } or null when no photo was sent.
     */
    async prepare(file) {
      if (!file) return null;
      // An empty <input type=file> is submitted as a part with no filename and no bytes.
      if (file.size === 0 && !file.originalname) return null;
      if (file.size > config.maxPhotoBytes) {
        throw new ApiError(413, 'PHOTO_TOO_LARGE', 'Fotografie může mít nejvýše 5 MiB.', {
          photo: 'Fotografie může mít nejvýše 5 MiB.',
        });
      }
      const declared = MIME_TO_FORMAT[String(file.mimetype).toLowerCase()];
      const actual = sniff(file.buffer);
      if (!declared || !actual || declared !== actual) throw unsupported();

      let output;
      try {
        const meta = await sharp(file.buffer, { failOn: 'error', limitInputPixels: 50_000_000 }).metadata();
        if (meta.format !== actual) throw new Error(`format mismatch ${meta.format}`);
        let pipeline = sharp(file.buffer, { failOn: 'error', limitInputPixels: 50_000_000 }).rotate();
        if (actual === 'jpeg') pipeline = pipeline.jpeg({ quality: 88 });
        else if (actual === 'png') pipeline = pipeline.png();
        else pipeline = pipeline.webp({ quality: 88 });
        output = await pipeline.toBuffer(); // forces a full decode
      } catch {
        throw unsupported('Soubor se nepodařilo načíst jako obrázek.');
      }
      return { buffer: output, ext: EXT[actual] };
    },

    /** Writes the prepared photo under a random name; returns the name stored in SQLite. */
    write(prepared) {
      const name = `${crypto.randomBytes(16).toString('hex')}.${prepared.ext}`;
      fs.writeFileSync(path.join(config.photoDir, name), prepared.buffer, { flag: 'wx' });
      return name;
    },

    remove(name) {
      if (!name || !PHOTO_NAME_RE.test(name)) return;
      fs.rmSync(path.join(config.photoDir, name), { force: true });
    },

    url(name) {
      if (!name) return null;
      // Relative (no leading slash) = resolved against the API base, e.g. …/api/v1/photos/<name>
      return `${config.publicApiBaseUrl}photos/${name}`;
    },
  };
}
