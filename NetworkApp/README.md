# The app

The real Build Your Network app: its own screens, the same server and accounts as the website. Expo, plain JavaScript.
It takes over from `android-app/`, which shows the website and stays as the fallback until this one is on Google Play.

- `src/screens` one file per screen, `src/ui` the shared pieces, `src/utils/words.js` choices and wording that must match the website (a test checks).
- Every request sends `X-BYN-App: 1`. The server then keeps the sign-in for 30 days and renews it when the app opens.
- Test: `npx jest`.
- Look at it on a computer with made-up data: `EXPO_PUBLIC_API=http://127.0.0.1:4555 npx expo export -p web`. Without that variable a preview talks to the LIVE site.
- Test build, in Git Bash: `EAS_NO_VCS=1 EAS_PROJECT_ROOT="$(cygpath -m "$PWD")" npx eas-cli build --platform android --profile preview`
- Raise `versionCode` in `app.json` for every build sent to Google Play.
