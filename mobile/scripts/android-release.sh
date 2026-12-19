#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

version=$(node -p "require('./app.json').expo.version")
code=$(node -p "require('./app.json').expo.android.versionCode")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ "$version" == "$(node -p "require('./package.json').version")" ]]
[[ "$code" =~ ^[0-9]+$ ]]
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK path}"
: "${NOTED_ANDROID_KEYSTORE:?Set NOTED_ANDROID_KEYSTORE to the release keystore path}"
: "${NOTED_ANDROID_STOREPASS:?Load the release keystore password from secure storage}"
: "${NOTED_ANDROID_KEY_ALIAS:?Set the release key alias}"
: "${NOTED_ANDROID_CERT_SHA256:?Set the expected release certificate SHA-256 fingerprint}"
export NOTED_ANDROID_KEYPASS="${NOTED_ANDROID_KEYPASS:-$NOTED_ANDROID_STOREPASS}"
export CI=1 EXPO_NO_DOTENV=1
unset EXPO_PUBLIC_DEFAULT_SERVER
sdk="$ANDROID_HOME/build-tools/37.0.0"
output="${NOTED_ANDROID_OUTPUT:-$PWD/dist/release}"
mkdir -p "$output"
output=$(realpath "$output")

if [[ "${NOTED_ANDROID_REUSE_PREBUILD:-0}" != 1 ]]; then
  npx --no-install expo prebuild --clean --platform android --no-install
fi
gradle=(android/gradlew -p android --max-workers="${NOTED_GRADLE_WORKERS:-3}")
"${gradle[@]}" :app:assembleRelease

apk_dir=android/app/build/outputs/apk/release
verify() {
  local artifact=$1 fingerprint
  fingerprint=$("$sdk/apksigner" verify --verbose --print-certs "$artifact" |
    awk '/certificate SHA-256 digest:/ {print $NF}' | sort -u)
  [[ "$fingerprint" == "$NOTED_ANDROID_CERT_SHA256" ]] || {
    echo "Unexpected APK signing certificate" >&2; exit 1;
  }
}

# AGP's React Native pick-first entries can retain some x86 libraries
# in universal output even when JNI packaging excludes that ABI.
strip_x86() {
  python3 - "$1" "$2" <<'PYZIP'
from copy import copy
from pathlib import Path
from shutil import copyfileobj
from sys import argv
from zipfile import ZipFile

archive = Path(argv[1])
prefix = argv[2]
filtered = archive.with_suffix(archive.suffix + '.filtered')
with ZipFile(archive) as source:
    kept = [entry for entry in source.infolist() if not entry.filename.startswith(prefix)]
    if len(kept) == len(source.infolist()):
        raise SystemExit(0)
    with ZipFile(filtered, 'w') as output:
        output.comment = source.comment
        for entry in kept:
            with source.open(entry) as old, output.open(copy(entry), 'w') as new:
                copyfileobj(old, new)
filtered.replace(archive)
PYZIP
}

for abi in universal armeabi-v7a arm64-v8a x86_64; do
  name="noted-android-v$version"
  if [[ "$abi" != universal ]]; then name="$name-$abi"; fi
  source="$apk_dir/app-$abi-release-unsigned.apk"
  if [[ "$abi" == universal ]]; then
    source_copy="$output/$name-unsigned.apk"
    cp "$source" "$source_copy"
    strip_x86 "$source_copy" 'lib/x86/'
    source="$source_copy"
  fi
  aligned="$output/$name-aligned.apk"
  "$sdk/zipalign" -f -P 16 4 "$source" "$aligned"
  "$sdk/apksigner" sign --ks "$NOTED_ANDROID_KEYSTORE" --ks-key-alias "$NOTED_ANDROID_KEY_ALIAS" \
    --ks-pass env:NOTED_ANDROID_STOREPASS --key-pass env:NOTED_ANDROID_KEYPASS \
    --out "$output/$name.apk" "$aligned"
  rm -f "$aligned" "$output/$name.apk.idsig"
  if [[ "$abi" == universal ]]; then rm -f "$source_copy"; fi
  verify "$output/$name.apk"
done

# AGP resource shrinking produces one output per ABI in split mode.
# Generate the bundle in an invocation with a single output.
"${gradle[@]}" -PnotedSplitApks=false :app:bundleRelease

aab="$output/noted-android-v$version.aab"
unsigned_aab="$output/noted-android-v$version-unsigned.aab"
cp android/app/build/outputs/bundle/release/app-release.aab "$unsigned_aab"
strip_x86 "$unsigned_aab" 'base/lib/x86/'
strip_x86 "$unsigned_aab" 'BUNDLE-METADATA/com.android.tools.build.debugsymbols/x86/'
jarsigner -keystore "$NOTED_ANDROID_KEYSTORE" -storepass:env NOTED_ANDROID_STOREPASS \
  -keypass:env NOTED_ANDROID_KEYPASS -signedjar "$aab" \
  "$unsigned_aab" "$NOTED_ANDROID_KEY_ALIAS"
rm -f "$unsigned_aab"
jarsigner -verify "$aab"

manifest=$("$sdk/aapt" dump badging "$output/noted-android-v$version.apk")
min=$(awk -F"'" '/^sdkVersion:/ {print $2}' <<< "$manifest")
target=$(awk -F"'" '/^targetSdkVersion:/ {print $2}' <<< "$manifest")
grep -Fq "package: name='net.offbyhabit.noted' versionCode='$code' versionName='$version'" <<< "$manifest"
grep -Fxq "native-code: 'arm64-v8a' 'armeabi-v7a' 'x86_64'" <<< "$manifest"
if grep -q '^application-debuggable' <<< "$manifest"; then
  echo "Release APK must not be debuggable" >&2; exit 1
fi
printf '{"version":"%s","versionCode":%s,"applicationId":"net.offbyhabit.noted","minSdk":%s,"targetSdk":%s,"abis":["arm64-v8a","armeabi-v7a","x86_64"],"certificateSha256":"%s","commit":"%s"}\n' \
  "$version" "$code" "$min" "$target" "$NOTED_ANDROID_CERT_SHA256" "$(git rev-parse HEAD)" > "$output/version.json"
(
  cd "$output"
  sha256sum "noted-android-v$version.apk" "noted-android-v$version-"*.apk "noted-android-v$version.aab" version.json > SHA256SUMS.txt
  sha256sum --check SHA256SUMS.txt
)
