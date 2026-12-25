const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const config = require("./config");
const { fail } = require("./util");

const memory = (megabytes, files) => multer({ storage: multer.memoryStorage(), limits: { fileSize: megabytes * 1024 * 1024, files } });

/** The type comes from the bytes. The browser's file name and MIME type can say anything. */
function imageExtension(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ".png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return ".jpg";
  if (buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") return ".webp";
  return null;
}

function saveImages(files, dir, prefix) {
  const named = files.map(file => {
    const ext = imageExtension(file.buffer);
    if (!ext) fail(400, "الصور المسموحة: PNG أو JPG أو WEBP.");
    return { name: `${prefix}-${crypto.randomUUID()}${ext}`, buffer: file.buffer };
  });
  for (const file of named) fs.writeFileSync(path.join(dir, file.name), file.buffer);
  return named.map(file => file.name);
}

const removeFile = (dir, name) => { if (name) fs.rm(path.join(dir, path.basename(name)), { force: true }, () => {}); };

module.exports = {
  logoUpload: memory(2, 1).single("logo"),
  photoUpload: memory(5, 6).array("photos", 6),
  evidenceUpload: memory(5, 5).array("evidence", 5),
  analysisUpload: memory(2, 5).array("photos", 5),
  saveImages, removeFile, UPLOAD_DIR: config.UPLOAD_DIR, EVIDENCE_DIR: config.EVIDENCE_DIR
};
