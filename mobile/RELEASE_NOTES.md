# noted. for Android 1.0.0

Use your existing noted. account to open the same workspace as the web app. The default server is https://noted.offbyhabit.net. You can also connect to a compatible self-hosted noted. HTTPS server.

The mobile workspace includes native notes and notebooks, offline editing and search, revision history, favorites, tags, sharing, mind maps, knowledge graphs, and context retrieval. Local AI conversations require an authorized model on your server. The app uses a native Markdown editor and preserves Markdown source across devices.

## Install

The APK supports Android 7.0 and newer (API 24+) and targets Android 16 (API 36). Supported CPU architectures are ARM64, ARMv7, and x86-64.

1. Download `noted-android-v1.0.0.apk` from the release. Use the universal build unless you know your device ABI.
2. Compare the file with its entry in `SHA256SUMS.txt`. The `version.json` asset records the minimum and targeted Android API levels and release certificate fingerprint.
3. Open the APK on the device and grant installation permission to the browser or file manager if Android asks. Open noted. and sign in.

The split APKs carry the same application ID and signing key. An Android App Bundle is available for store submission.

## Limitations

- Markdown preview renders a subset of mathematical notation and Mermaid flowcharts. Source remains available for constructs outside that subset.
- Sync runs on reconnection and app resume. Pending changes persist while the app is closed and can sync when Android or iOS grants background execution and secure storage is available.
- Registration, password recovery, and local generation depend on server configuration and account permissions.
- iOS uses the same source and app configuration. This release contains Android artifacts.
