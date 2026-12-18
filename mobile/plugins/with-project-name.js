const {withSettingsGradle} = require('expo/config-plugins');

// Keep the displayed name "noted." while giving Gradle a valid project name.
module.exports = config =>
  withSettingsGradle(config, gradle => {
    gradle.modResults.contents = gradle.modResults.contents.replace(
      /^\s*rootProject\.name\s*=.*$/m,
      "\nrootProject.name = 'noted-mobile'",
    );
    return gradle;
  });
