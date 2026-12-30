const { withGradleProperties } = require("expo/config-plugins");

const KEY = "expo.android.cmakeObjectPathMax";

/**
 * Tanpa ini, build di Windows gagal karena path hasil kompilasi C++ melebihi 260 karakter.
 * Nilai 0 mengembalikan bawaan CMake, yang memendekkan path terlalu panjang secara otomatis.
 * https://docs.expo.dev/troubleshooting/windows-long-paths/
 */
module.exports = (config) =>
  withGradleProperties(config, (config) => {
    config.modResults = config.modResults.filter((item) => item.key !== KEY);
    config.modResults.push({ type: "property", key: KEY, value: "0" });
    return config;
  });
