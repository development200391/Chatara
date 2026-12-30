const {
  AndroidConfig,
  withAndroidColors,
  withAndroidColorsNight,
  withAndroidStyles,
} = require("expo/config-plugins");

const NAME = "dialogAction";
const { assignColorValue } = AndroidConfig.Colors;

/** Warna tombol di dialog Android, sebagai ganti hijau toska bawaannya. */
module.exports = (config, { light, dark }) => {
  const withLight = withAndroidColors(config, (config) => {
    config.modResults = assignColorValue(config.modResults, { name: NAME, value: light });
    return config;
  });
  const withBoth = withAndroidColorsNight(withLight, (config) => {
    config.modResults = assignColorValue(config.modResults, { name: NAME, value: dark });
    return config;
  });
  return withAndroidStyles(withBoth, (config) => {
    config.modResults = AndroidConfig.Styles.assignStylesValue(config.modResults, {
      add: true,
      parent: AndroidConfig.Styles.getAppThemeGroup(),
      name: "colorAccent",
      value: `@color/${NAME}`,
    });
    return config;
  });
};
