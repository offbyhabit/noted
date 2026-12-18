# noted. mobile

This is the Expo companion for the existing noted. server. Enter the HTTPS URL of a compatible self-hosted installation on the connection screen. Only optional public defaults belong in `.env`. Passwords are transient and the opaque session is persisted through SecureStore.

```sh
npm ci
npm run check
npm test
npm run android
```

Use a configured Android SDK or an iOS development machine with Xcode. The web workspace is a separate build. [Backend compatibility](BACKEND.md).
