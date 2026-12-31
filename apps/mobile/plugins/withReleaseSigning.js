const { withAppBuildGradle } = require("expo/config-plugins");

const BEFORE =
  "            signingConfig signingConfigs.debug\n            def enableShrinkResources";

/**
 * Menandatangani APK rilis dengan keystore di luar repo, dari variabel `CHATARA_KEYSTORE` (alamat
 * berkasnya) dan `CHATARA_KEYSTORE_PASSWORD`. Tanpa keduanya, APK-nya memakai kunci percobaan dan
 * hanya cocok untuk emulator.
 */
module.exports = (config) =>
  withAppBuildGradle(config, (config) => {
    const { contents } = config.modResults;
    if (!contents.includes(BEFORE)) {
      throw new Error("Isi build.gradle dari Expo berubah. Sesuaikan withReleaseSigning.js.");
    }
    config.modResults.contents = contents
      .replace(
        "    signingConfigs {\n",
        `    signingConfigs {
        release {
            def keystore = System.getenv('CHATARA_KEYSTORE')
            if (keystore) {
                storeFile file(keystore)
                storePassword System.getenv('CHATARA_KEYSTORE_PASSWORD')
                keyAlias 'chatara'
                keyPassword System.getenv('CHATARA_KEYSTORE_PASSWORD')
            }
        }
`,
      )
      .replace(
        BEFORE,
        BEFORE.replace(
          "signingConfigs.debug",
          "System.getenv('CHATARA_KEYSTORE') ? signingConfigs.release : signingConfigs.debug",
        ),
      );
    return config;
  });
