# noted. mobile

The native Expo client uses the same Go API and PostgreSQL workspace as the web app. The default server is `https://noted.offbyhabit.net`. A compatible self-hosted HTTPS origin can be entered on the connection screen.

Use Node 24, JDK 17, Android platform 37, build tools 37.0.0, NDK 27.1.12297006, CMake 3.22.1, and Info-ZIP `zip` and `unzip`. The workspace requires a native build with the SQLCipher config plugin enabled.

```sh
npm ci
npm run check
npm run lint
npm test
npm run android
```

Run `NOTED_TEST_DATABASE_URL=<disposable-postgres-url> bash mobile/scripts/test-integration.sh` from the repository root for the live HTTPS API test. It starts noted. against the specified isolated database and signs its loopback listener with a temporary test CA. See [backend compatibility](BACKEND.md) and [progress](PROGRESS.md).

## Android releases

1. Update the Expo version, Android `versionCode`, iOS `buildNumber`, npm version and lockfile together. Increase `versionCode` for every Android update. Update [release notes](RELEASE_NOTES.md).
2. Run the checks above on the candidate branch and verify the signed APK on a compatible emulator or device.
3. Push a `mobile-v<version>` tag at the exact checked commit. The [mobile workflow](../.github/workflows/mobile.yml) builds, signs, checks, publishes, and downloads the release to compare hashes. Mobile tags target the mobile candidate without promoting the server's `main` branch. If an unpublished build reserved the plain tag, a retry at a corrected commit can use `mobile-v<version>-r1` without moving the original tag.
4. For a local release, set `ANDROID_HOME`, `JAVA_HOME`, `NOTED_ANDROID_KEYSTORE`, `NOTED_ANDROID_STOREPASS`, `NOTED_ANDROID_KEY_ALIAS`, and `NOTED_ANDROID_CERT_SHA256`, then run `bash mobile/scripts/android-release.sh` from the repository root. Set `NOTED_ANDROID_KEYPASS` only if the key uses a distinct password. The script emits universal and ABI APKs, AAB, checksums, and version metadata in `mobile/dist/release` unless `NOTED_ANDROID_OUTPUT` is set.

GitHub Actions uses the encrypted repository secrets `NOTED_ANDROID_KEYSTORE_BASE64`, `NOTED_ANDROID_STOREPASS`, and, if needed, `NOTED_ANDROID_KEYPASS`. Set the public repository variables `NOTED_ANDROID_KEY_ALIAS` and `NOTED_ANDROID_CERT_SHA256` to the release alias and lowercase certificate fingerprint without separators. Base64 encodes the keystore for secret transport. The encrypted GitHub secret and the PKCS#12 password protect it.

### Signing key backup and recovery

Keep the password-protected PKCS#12 file outside the checkout, with access limited to release operators. Back up the file to an encrypted, separately controlled vault or offline volume and keep the password in the operator's password manager. Preserve the alias and public SHA-256 certificate fingerprint alongside the release record. Use a separate operator session to verify the backup with `keytool -list`, then compare its certificate with `apksigner verify --print-certs` on a published APK. Recover the original keystore and password into the release runner to sign updates. A newly generated key cannot update installations signed with the original key.

## iOS

The bundle identifier is `net.offbyhabit.noted`. On macOS, build with `npx expo prebuild --clean --platform ios` and archive from the generated Xcode project with an Apple developer team and a matching App Store Connect record. Set the organization's export compliance answers and signing profile in the Apple release environment. Verify native glass, fallback materials, appearance, safe areas, and encrypted SQLite on a simulator and physical device before TestFlight submission.
