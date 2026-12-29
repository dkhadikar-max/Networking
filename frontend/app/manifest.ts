import type { MetadataRoute } from 'next';

// Lets phones install the site as an app. The Android app (android-app/) opens the same start page.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Build Your Network',
    short_name: 'BYN',
    description: 'Meet people by what they are looking for.',
    start_url: '/discover',
    scope: '/',
    display: 'standalone',
    background_color: '#FFF4EC',
    theme_color: '#FFFFFF',
    icons: [
      { src: '/icons/app-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/app-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/app-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
