// The Android app shows this website. Google Play does not allow digital goods to be sold inside an app through
// another payment service, so checkout has to know where it is running.
const PACKAGE = 'com.buildyournetwork.app';
const KEY = 'byn_android_app';

// Android names the app that opened the page as the referrer, on the first page only. Call this on every load.
export function rememberAndroidApp(): void {
  try {
    if (document.referrer.startsWith(`android-app://${PACKAGE}`)) sessionStorage.setItem(KEY, '1');
  } catch { /* storage blocked: isAndroidApp still checks the referrer */ }
}

export function isAndroidApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (document.referrer.startsWith(`android-app://${PACKAGE}`)) return true;
  try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; }
}
