"use strict";

const path = require("path");

const IMAGE_FILE = /^[a-f0-9]{64}\.(jpg|png|webp)$/;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MIME = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

function imageCacheDir(userData) {
  return path.resolve(userData, "cache", "genui-images");
}

function resolveImagePath(userData, src) {
  const prefix = "nuiimg://g/";
  if (typeof src !== "string" || !src.startsWith(prefix)) return null;
  const filename = src.slice(prefix.length);
  if (filename.includes("\n") || !IMAGE_FILE.test(filename)) return null;
  const root = imageCacheDir(userData);
  const file = path.resolve(root, filename);
  return file.startsWith(root + path.sep) ? file : null;
}

module.exports = { resolveImagePath, imageCacheDir, IMAGE_FILE, MAX_IMAGE_BYTES, MIME };
