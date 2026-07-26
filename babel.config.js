module.exports = function babelConfig(api) {
  api.cache(true);
  return {
    presets: ["babel-preset-expo"],
    // three.js ships static class blocks, which Metro's development transform
    // does not parse without this plugin.
    plugins: ["@babel/plugin-transform-class-static-block"],
  };
};
