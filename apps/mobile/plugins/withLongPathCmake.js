/**
 * Windows only: the Android SDK's default CMake (3.22) ships ninja 1.10, which cannot open paths over
 * 260 characters, and the object paths of react-native-reanimated (which expo-router brings in) under
 * node_modules are longer. Points
 * Gradle at the newest CMake installed in the SDK (4.0.3 ships ninja 1.12, which can) through
 * android/local.properties. Install one with the SDK Manager (SDK Tools > CMake) if none is newer.
 */
const fs = require("node:fs");
const path = require("node:path");
const { withDangerousMod } = require("expo/config-plugins");

const byVersion = (a, b) => {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
};

module.exports = function withLongPathCmake(config) {
  return withDangerousMod(config, ["android", (c) => {
    const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
    if (process.platform !== "win32" || !sdk || !fs.existsSync(path.join(sdk, "cmake"))) return c;
    const newest = fs.readdirSync(path.join(sdk, "cmake")).filter((v) => /^\d+\.\d+\.\d+$/.test(v)).sort(byVersion).at(-1);
    if (!newest || byVersion(newest, "3.31.0") < 0) {
      console.warn(`withLongPathCmake: no CMake 3.31 or newer in ${sdk}\\cmake; native builds may fail on long paths.`);
      return c;
    }
    const file = path.join(c.modRequest.platformProjectRoot, "local.properties");
    const kept = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("cmake.dir=")) : [];
    const escaped = path.join(sdk, "cmake", newest).replace(/\\/g, "\\\\").replace(":", "\\:");
    fs.writeFileSync(file, [...kept, `cmake.dir=${escaped}`].join("\n") + "\n");
    return c;
  }]);
};
