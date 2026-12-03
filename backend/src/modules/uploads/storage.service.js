const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { storage: cfg } = require('../../config');
const { ApiError } = require('../../utils/response');

/**
 * Image storage abstraction.
 *  - 'cloudinary' : live (Cloudinary account joiye)
 *  - 'local'      : dev - backend/uploads ma save, /uploads/... thi serve
 * Badha providers ma SAME interface: upload(buffer, mime) / remove(publicId) / isOwnImage(url)
 */
const SUB_FOLDER = 'question-images';
const UPLOAD_DIR = path.resolve(__dirname, '..', '..', '..', 'uploads');

// ---- Image type: extension par nahi, file na magic bytes par bharoso (SVG jaan-bujhi ne allow nathi) ----
function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (buf.slice(0, 4).toString('ascii') === 'GIF8') return { mime: 'image/gif', ext: 'gif' };
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

// ---------------- Cloudinary ----------------
let cld;
const cloudinary = () => {
  if (!cld) {
    cld = require('cloudinary').v2;
    cld.config({ cloud_name: cfg.cloudName, api_key: cfg.apiKey, api_secret: cfg.apiSecret, secure: true });
  }
  return cld;
};
const cloudFolder = `${cfg.folder}/${SUB_FOLDER}`;
const cloudPrefix = () => `https://res.cloudinary.com/${cfg.cloudName}/image/upload/`;

const cloudinaryProvider = {
  name: 'cloudinary',
  upload(buffer) {
    return new Promise((resolve, reject) => {
      const stream = cloudinary().uploader.upload_stream(
        {
          folder: cloudFolder,
          resource_type: 'image',
          unique_filename: true,
          overwrite: false,
          allowed_formats: ['jpg', 'png', 'webp', 'gif'],
          transformation: [{ width: 1600, height: 1600, crop: 'limit' }], // moti image nani (storage + app speed)
        },
        (err, r) => (err ? reject(err) : resolve({ url: r.secure_url, publicId: r.public_id, bytes: r.bytes, width: r.width, height: r.height })),
      );
      stream.end(buffer);
    });
  },
  async remove(publicId) {
    if (!publicId || !publicId.startsWith(`${cloudFolder}/`)) return false; // biji folder ni file kyarey delete nahi
    const r = await cloudinary().uploader.destroy(publicId, { resource_type: 'image' });
    return r.result === 'ok';
  },
  // url + publicId banne amari j storage na hovi joiye ane ek bija sathe match thavi joiye
  isOwnImage: (url, publicId) =>
    typeof url === 'string' && typeof publicId === 'string' &&
    !url.includes('..') && !publicId.includes('..') &&
    url.startsWith(cloudPrefix()) && publicId.startsWith(`${cloudFolder}/`) && url.includes(`/${publicId}.`),
};

// ---------------- Local (dev) ----------------
const localProvider = {
  name: 'local',
  async upload(buffer, type) {
    const dir = path.join(UPLOAD_DIR, SUB_FOLDER);
    await fs.promises.mkdir(dir, { recursive: true });
    const id = crypto.randomBytes(12).toString('hex');
    await fs.promises.writeFile(path.join(dir, `${id}.${type.ext}`), buffer);
    return { url: `${cfg.publicUrl}/uploads/${SUB_FOLDER}/${id}.${type.ext}`, publicId: `${SUB_FOLDER}/${id}.${type.ext}`, bytes: buffer.length };
  },
  async remove(publicId) {
    const m = /^question-images\/([a-f0-9]{24}\.(?:jpg|png|gif|webp))$/.exec(publicId || '');
    if (!m) return false;
    try {
      await fs.promises.unlink(path.join(UPLOAD_DIR, SUB_FOLDER, m[1]));
      return true;
    } catch {
      return false;
    }
  },
  isOwnImage: (url, publicId) =>
    typeof url === 'string' && /^question-images\/[a-f0-9]{24}\.(?:jpg|png|gif|webp)$/.test(publicId || '') && url === `${cfg.publicUrl}/uploads/${publicId}`,
};

const provider = cfg.mode === 'cloudinary' ? cloudinaryProvider : localProvider;

/** Buffer validate karine upload kare */
async function uploadImage(buffer) {
  const type = sniffImage(buffer);
  if (!type) throw new ApiError(400, 'Only JPG, PNG, WEBP or GIF images are allowed');
  try {
    const r = await provider.upload(buffer, type);
    return { ...r, provider: provider.name };
  } catch (e) {
    if (e instanceof ApiError) throw e;
    console.error('Image upload failed:', e?.message || e);
    throw new ApiError(502, 'Image upload failed. Please try again');
  }
}

/** Best-effort delete (error API ne fail nathi karti) */
async function removeImage(publicId) {
  try {
    return await provider.remove(publicId);
  } catch (e) {
    console.error('Image delete failed:', e?.message || e);
    return false;
  }
}

module.exports = {
  uploadImage, removeImage, sniffImage,
  isOwnImage: (url, publicId) => provider.isOwnImage(url, publicId),
  providerName: provider.name,
  UPLOAD_DIR,
};
