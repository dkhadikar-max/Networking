'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { isAndroidApp } from '@/lib/androidApp';

const never = () => () => {};

// Google Play doesn't let an app show or link to another way to pay for digital goods, so prices and the way to buy
// are left out when the site runs inside the Android app. Everywhere else, and in the page's HTML, they are there.
export default function NotInApp({ children, instead = null }: { children: ReactNode; instead?: ReactNode }) {
  const inApp = useSyncExternalStore(never, isAndroidApp, () => false);
  return <>{inApp ? instead : children}</>;
}
