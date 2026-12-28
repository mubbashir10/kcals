import type { Metadata, Viewport } from "next";
import { Suspense, ViewTransition } from "react";
import { Bricolage_Grotesque, Figtree, Geist_Mono } from "next/font/google";
import "./globals.css";
import {
  THEME_BOOT_SCRIPT,
  ThemeProvider,
} from "@/components/theme-provider";
import { NavProgress } from "@/components/nav-progress";
import { PullToRefresh } from "@/components/pull-to-refresh";
import { ServiceWorkerRegister } from "@/components/sw-register";
import { NativeBridge } from "@/components/native/native-bridge";
import { AppUpdate } from "@/components/native/app-update";
import { GetAppBanner } from "@/components/get-app-banner";
import { TimezoneSync } from "@/components/timezone-sync";
import { Toaster } from "@/components/toaster";
import { getSiteUrl } from "@/lib/site";

// Text: a friendly geometric sans that stays clear at the small sizes the
// food rows and captions run at.
const figtree = Figtree({
  variable: "--font-body",
  subsets: ["latin"],
});

// Only for a couple of code snippets, so not worth preloading on every route.
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});

// Numbers and headings. opsz is what lets one file be tight and punchy at the
// ring's size and still open at a card title's.
const bricolage = Bricolage_Grotesque({
  variable: "--font-display",
  subsets: ["latin"],
  axes: ["opsz"],
});

// Public URL used by social-card crawlers (Slack, iMessage, Twitter, etc.)
// to resolve relative paths in og:image / twitter:image.
const siteUrl = getSiteUrl();

const title = "kcals — a beautifully simple calorie tracker";
const description =
  "Track meals, hit your goals, share progress with the people you eat with. Free, fast, and minimal.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: title,
    template: "%s · kcals",
  },
  description,
  applicationName: "kcals",
  keywords: [
    "calorie tracker",
    "macro tracker",
    "weight tracking",
    "TDEE calculator",
    "BMR calculator",
    "nutrition log",
    "food log",
    "USDA food database",
  ],
  authors: [{ name: "kcals" }],
  creator: "kcals",
  // Icons handled by app/icon.tsx + app/apple-icon.tsx file conventions.
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "kcals",
    // Translucent status bar so our ambient gradient bleeds into it on iOS.
    statusBarStyle: "black-translucent",
  },
  openGraph: {
    type: "website",
    siteName: "kcals",
    url: siteUrl,
    title,
    description,
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  themeColor: [
    // The theme's --background in each mode (see globals.css).
    { media: "(prefers-color-scheme: light)", color: "#f5f4fb" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
  width: "device-width",
  initialScale: 1,
  // Lets the page draw under the notch and home indicator; the safe-area
  // padding in globals.css keeps content clear of them.
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${figtree.variable} ${geistMono.variable} ${bricolage.variable} h-full antialiased`}
    >
      <head>
        {/* Blocks paint until the theme class is on <html> — prevents
            light/dark flash on first load. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <Suspense fallback={null}>
          <NavProgress />
        </Suspense>
        <PullToRefresh />
        <ThemeProvider>
          <ViewTransition
            enter={{
              "nav-forward": "nav-forward",
              "nav-back": "nav-back",
              default: "fade",
            }}
            exit={{
              "nav-forward": "nav-forward",
              "nav-back": "nav-back",
              default: "fade",
            }}
            default="none"
          >
            {children}
          </ViewTransition>
        </ThemeProvider>
        <ServiceWorkerRegister />
        <NativeBridge />
        <GetAppBanner />
        <AppUpdate />
        <TimezoneSync />
        <Toaster />
      </body>
    </html>
  );
}
