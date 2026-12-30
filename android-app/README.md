# Android app

The app on Google Play. It opens https://buildyournetwork.online full screen (a Trusted Web Activity), so a change to the website is a change to the app. The real app in `NetworkApp/` will replace it.

- App ID `com.buildyournetwork.app`. Expo holds the signing key.
- Full screen only works while the website serves `frontend/public/.well-known/assetlinks.json` with the fingerprint of the key that signed the app. Google Play signs with its own key: add that fingerprint too (Play Console, App integrity) before release, or the app shows a browser bar.
- Raise `versionCode` in `android/app/build.gradle` and `app.json` for every build sent to Google Play.

Build a test APK from this folder in Git Bash (`production` makes the bundle for Google Play). The two settings keep Expo from packing the whole repo:

    EAS_NO_VCS=1 EAS_PROJECT_ROOT="$(cygpath -m "$PWD")" npx eas-cli build --platform android --profile preview
