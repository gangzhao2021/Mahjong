// Expo modules are autolinked independently of React Native CLI dependencies.
// Keep the native SDK out of builds that do not offer WeChat.
const { withPodfile, withSettingsGradle } = require('expo/config-plugins');

module.exports = (config) => {
  withPodfile(config, (mod) => {
    const file = mod.modResults;
    if (!file.contents.includes("exclude: ['expo-wechat']")) {
      file.contents = file.contents.replace(/use_expo_modules!$/m, "use_expo_modules!(exclude: ['expo-wechat'])");
    }
    if (!file.contents.includes("exclude: ['expo-wechat']")) throw new Error('Could not exclude WeChat from CocoaPods');
    return mod;
  });
  return withSettingsGradle(config, (mod) => {
    const file = mod.modResults;
    const exclude = 'expoAutolinking.exclude = ["expo-wechat"]';
    if (!file.contents.includes(exclude)) {
      file.contents = file.contents.replace('expoAutolinking.useExpoModules()', exclude + '\n$&');
    }
    if (!file.contents.includes(exclude)) throw new Error('Could not exclude WeChat from Gradle');
    return mod;
  });
};
