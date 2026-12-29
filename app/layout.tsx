import type { Metadata, Viewport } from "next";
import { Poppins, Roboto } from "next/font/google";
import { AppProviders } from "@/components/providers/app-providers";
import { ServiceWorkerRegister } from "@/components/pwa/sw-register";
import { Toaster } from "@/components/ui/sonner";
import { PWA_THEME_COLOR } from "@/lib/pwa/constants";
import "driver.js/dist/driver.css";
import "./globals.css";

// `||`, not `??`: an empty NEXT_PUBLIC_SITE_URL (Docker build arg default, empty dashboard value) made new URL("") fail the build.
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "http://localhost:3000";
const siteName = "ROBY-HUB";
const defaultTitle = "ROBY-HUB | Executive CRM Platform";
const defaultDescription =
  "ROBY-HUB helps teams manage clients, suppliers, notes, follow-ups, and operational context in one place.";

const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["100", "200", "300", "400", "500", "600", "700", "800", "900"],
  style: ["normal", "italic"],
  display: "swap",
});

const roboto = Roboto({
  variable: "--font-roboto",
  subsets: ["latin"],
  weight: ["100", "300", "400", "500", "700", "900"],
  style: ["normal", "italic"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: defaultTitle,
    template: "%s | ROBY-HUB",
  },
  description: defaultDescription,
  applicationName: siteName,
  referrer: "origin-when-cross-origin",
  keywords: [
    "CRM",
    "client management",
    "supplier management",
    "follow-up tracking",
    "business notes",
    "executive crm",
  ],
  authors: [{ name: "Roby Team" }],
  creator: "Roby Team",
  publisher: "ROBY-HUB",
  alternates: {
    canonical: "/",
    languages: {
      en: "/",
      fr: "/",
    },
  },
  category: "business",
  // M05/B4: installable PWA (app/manifest.ts is linked automatically). iOS home-screen web app + touch icon.
  appleWebApp: {
    capable: true,
    title: "ROBY-HUB",
    statusBarStyle: "default",
  },
  icons: {
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  other: {
    "apple-mobile-web-app-capable": "yes",
  },
  robots: {
    index: true,
    follow: true,
    nocache: false,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    alternateLocale: ["fr_FR"],
    url: siteUrl,
    siteName,
    title: defaultTitle,
    description: defaultDescription,
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "ROBY-HUB - Executive CRM Platform",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: defaultTitle,
    description: defaultDescription,
    images: ["/twitter-image"],
  },
};

export const viewport: Viewport = {
  themeColor: PWA_THEME_COLOR,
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
      className={`${poppins.variable} ${roboto.variable} h-full min-h-full antialiased`}
    >
      <body className="flex min-h-dvh flex-col overflow-x-hidden">
        <AppProviders>
          {children}
          <ServiceWorkerRegister />
          <Toaster position="top-center" richColors />
        </AppProviders>
      </body>
    </html>
  );
}
