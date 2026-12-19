const {withAppBuildGradle, withGradleProperties} = require('expo/config-plugins');

module.exports = config => {
  config = withGradleProperties(config, result => {
    const options = {
      'android.enableMinifyInReleaseBuilds': 'true',
      'android.enableShrinkResourcesInReleaseBuilds': 'true',
      'android.enableBundleCompression': 'true',
      'expo.useLegacyPackaging': 'true',
      'expo.gif.enabled': 'false',
      'EX_DEV_CLIENT_NETWORK_INSPECTOR': 'false',
      reactNativeArchitectures: 'armeabi-v7a,arm64-v8a,x86_64',
    };
    result.modResults = result.modResults.filter(entry => entry.type !== 'property' || !(entry.key in options));
    for (const [key, value] of Object.entries(options)) result.modResults.push({type: 'property', key, value});
    return result;
  });
  return withAppBuildGradle(config, result => {
    const source = result.modResults.contents;
    const patched = source.replace(/(buildTypes\s*\{[\s\S]*?\brelease\s*\{[^}]*?)signingConfig signingConfigs\.debug/, '$1// Release artifacts are signed by scripts/android-release.sh.');
    if (patched === source && !source.includes('signed by scripts/android-release.sh')) {
      throw new Error('Expo changed the generated release signing configuration.');
    }
    const keepRules = "rootProject.file('../plugins/android-proguard.pro')";
    const configured = patched.includes(keepRules) ? patched : patched.replace(/("proguard-rules\.pro")/, '$1, ' + keepRules);
    const withSupportedAbis = configured.replace(/(\bjniLibs\s*\{)/, "$1\n            excludes += ['**/x86/**']");
    result.modResults.contents = withSupportedAbis.replace(/(^android \{\s*$)/m, `$1
    splits {
        abi {
            enable = (findProperty("notedSplitApks") ?: "true").toBoolean()
            reset()
            include 'armeabi-v7a', 'arm64-v8a', 'x86_64'
            universalApk true
        }
    }`);
    return result;
  });
};
