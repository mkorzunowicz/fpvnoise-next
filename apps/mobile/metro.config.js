// The stage 2 model ships as an asset (src/detector.ts).
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push("onnx");
module.exports = config;
