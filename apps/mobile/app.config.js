const { existsSync } = require("node:fs");
const { join } = require("node:path");

const FIREBASE_FILE = "./google-services.json";

/** Android hanya mau memasang pembaruan yang nomornya lebih besar. Versi 1.2.3 menjadi 10203. */
const versionCodeOf = (version) =>
  version.split(".").reduce((sum, part) => sum * 100 + Number(part), 0);

/**
 * Isinya dari app.json. Berkas dari Firebase tidak ikut di repo, dan tanpa berkas itu
 * aplikasinya tetap bisa dibuat, hanya tidak menerima notifikasi.
 */
module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    versionCode: versionCodeOf(config.version),
    ...(existsSync(join(__dirname, FIREBASE_FILE)) && { googleServicesFile: FIREBASE_FILE }),
  },
});
