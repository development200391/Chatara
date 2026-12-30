const { existsSync } = require("node:fs");
const { join } = require("node:path");

const FIREBASE_FILE = "./google-services.json";

/**
 * Isinya dari app.json. Berkas dari Firebase tidak ikut di repo, dan tanpa berkas itu
 * aplikasinya tetap bisa dibuat, hanya tidak menerima notifikasi.
 */
module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    ...(existsSync(join(__dirname, FIREBASE_FILE)) && { googleServicesFile: FIREBASE_FILE }),
  },
});
