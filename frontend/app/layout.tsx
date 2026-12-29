import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import CookieBanner from "@/components/ui/CookieBanner";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Build Your Network: Professional Networking by Intent",
  description: "Meet founders, operators, creators and investors who say what they are looking for. Free to join, in your browser.",
  metadataBase: new URL("https://buildyournetwork.online"),
  icons: {
    icon: [
      { url: "/icon.png", type: "image/png", sizes: "512x512" },
      { url: "/favicon.ico", sizes: "256x256 64x64 32x32 16x16" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title: "Build Your Network: Professional Networking by Intent",
    description: "Meet founders, operators, creators and investors who say what they are looking for. Free to join, in your browser.",
    url: "https://buildyournetwork.online",
    siteName: "Build Your Network",
    type: "website",
    images: [{ url: "/assets/logo.png", width: 1200, height: 630, alt: "Build Your Network" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Build Your Network",
    description: "Meet people by what they are looking for. Free to join.",
  },
  keywords: ["professional networking", "founder network", "startup community", "networking app", "build your network"],
};

export const viewport: Viewport = {
  themeColor: "#FFFFFF",
  // On Android the keyboard shrinks the page instead of covering it, so the box being typed in stays visible.
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} ${spaceGrotesk.variable} antialiased`} style={{ colorScheme: 'light' }}>
      <head>
        <meta name="color-scheme" content="light" />
        <meta name="darkreader-lock" content="true" />
      </head>
      <body className="min-h-full bg-[var(--bg)] text-[var(--text)]" style={{ colorScheme: 'light', backgroundColor: '#F6F8FA' }}>
        <link rel="preconnect" href="https://www.googletagmanager.com" />
        <link rel="llms.txt" href="/llms.txt" />
        <AuthProvider>
          {children}
          <CookieBanner />
        </AuthProvider>
      </body>
    </html>
  );
}

