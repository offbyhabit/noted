const {defineConfig} = require('eslint/config');
const expo = require('eslint-config-expo/flat');

module.exports = defineConfig([
  {ignores: ['android/**', 'ios/**', '.expo/**', 'dist/**']},
  expo,
]);
