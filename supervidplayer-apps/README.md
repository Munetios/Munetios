# SuperVidPlayer apps

Android phones and tablets, Android TV / Google TV, and iPhone / iPad. The apps show the web client from `../supervidplayer`, with an app layer on top.

| Folder | What it is |
|---|---|
| `web/mobile` | Phone layout and native features, shared by Android and iOS |
| `web/shared` | Media controls for Android's web view, used by phone and TV |
| `web/tv` | The TV interface, made for a remote. It reuses the web client's player, captions, settings and history |
| `android` | One Gradle project with two flavors, `mobile` and `tv` |
| `ios` | Xcode project. It loads supervidplayer.net and injects `web/mobile` |
| `scripts` | `build-web.mjs` copies the web files into the apps. `build-icons.mjs` makes the icons |

## Build

Run this first, and again after any change to the web client:

```
node scripts/build-web.mjs
```

**Android** (JDK from Android Studio, SDK platform 36):

```
cd android
./gradlew assembleMobileDebug assembleTvDebug
```

The APKs are in `android/app/build/outputs/apk`. Phones and TVs use the same app ID, `net.supervidplayer.app`.

**iOS** (needs a Mac with Xcode 16 or later): open `ios/SuperVidPlayer.xcodeproj`, choose your team under Signing & Capabilities, pick a simulator and press Run.

**APK on the website:** the sidebar's "Get the Android app" button downloads `supervidplayer/download/SuperVidPlayer.apk`. To update it, raise `versionCode` for `mobile` in `android/app/build.gradle.kts`, then:

```
node scripts/build-web.mjs
cd android && ./gradlew assembleMobileRelease
cp app/build/outputs/apk/mobile/release/app-mobile-release.apk ../../supervidplayer/download/SuperVidPlayer.apk
```

and deploy the site.

## Emulators

```
emulator -avd SuperVidPlayer_TV
adb install -r android/app/build/outputs/apk/tv/debug/app-tv-debug.apk
adb shell am start -n net.supervidplayer.app/.MainActivity
```

Debug builds can use a local server instead of supervidplayer.net:

```
adb reverse tcp:3000 tcp:3000
adb shell am start -n net.supervidplayer.app/.MainActivity --es origin http://localhost:3000
```

## Before release

- **Signing:** `~/.android/supervidplayer-net-release.properties` holds the password for the release key next to it, `supervidplayer-net-release.jks`. Keep both out of the project folder. Back up both files: without them, installed apps can't be updated. Give Google Play the same key, so people who installed the APK from the website can update from the Play Store too. For iOS, use an Apple Developer team for the App Store.
- **Links that open the app:** host `/.well-known/assetlinks.json` on supervidplayer.net with the signing key's SHA-256 fingerprint. iOS needs `apple-app-site-association` and the Associated Domains capability.
- **iOS content:** the iOS app loads the live site, so web client fixes reach it when the site is deployed. `web/mobile` changes need an app update. Android bundles both, so every change needs an app update.

## Store checklist

Already in the apps:

| Rule | Where |
|---|---|
| Report and block people (Apple 1.2, Google Play user content) | Video, comment, post and channel menus. On TV: the flag button in the player and on channels |
| See and undo blocks | Library sheet, Settings > Safety, and TV Settings |
| Delete the account inside the app (Apple 5.1.1(v), Google Play) | Library sheet, Settings > Privacy, and TV Settings. Removes SuperVidPlayer content first, then the Munetios account |
| Privacy policy, terms and contact | Same places |
| No third-party sign-in button (Apple 4.8) | The Google button is hidden on the sign-in page inside the apps |
| Text size | Follows the phone's setting |
| System media controls | Android phone and TV through `MediaControls.kt`; iOS through the web view |
| Privacy manifest | `ios/SuperVidPlayer/PrivacyInfo.xcprivacy` |

The web client and server were deployed on December 22, 2026. Deploy again after changing them.

To fill in by hand:

- **Google Play:** Data safety form, content rating, app access (a review account), and the account deletion link `https://supervidplayer.net/supervidplayer/settings#privacy`.
- **App Store:** privacy labels that match the privacy manifest, age rating, and a review account with a password.
- **Both:** screenshots, and someone who answers reports quickly.

## Not on TV

Uploads, Studio, comments, downloads, clips, posts, watch parties and dragging 360° video.

## Known limits

- Google blocks its sign-in page inside app web views, so accounts made with Google use Forgot password to set a password first.
- Sound stops when the app is in the background, except in picture-in-picture.
- No push notifications.
- Apple TV has no web view, so it would need a separate native app.

### Android browser sign-in check

Verify the release certificate association with `adb shell pm get-app-links net.supervidplayer.app`. The status for supervidplayer.net must be verified and opening supported links must be enabled. The browser used for sign-in must permit opening app links.

1. With a signed-in Munetios session at video.munetios.com in the default browser, clear only the Android app's data. Open a video and tap Sign in. Confirm that Android returns to the same video, shows the account, and retains it after restarting.
2. Repeat without a browser session. The app should offer regular sign-in. Add account should still open its own form.
3. Cancel the browser and retry. Check that a stale or unrelated callback cannot establish an app session. Repeat after Android reclaims the background process.
4. Check ordinary web sign-in with the app installed. The browser must retain its own session.
