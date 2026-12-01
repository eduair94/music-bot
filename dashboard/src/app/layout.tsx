import Analytics from "@/components/analytics/Analytics";
import AssistantBubble from "@/components/assistant/AssistantBubble";
import { ANALYTICS_ENABLED } from "@/lib/analytics/config";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, SITE_URL } from "@/lib/site";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Self-hosted, slimmed copies of Bricolage Grotesque, Instrument Sans and JetBrains Mono
// (scripts/slim-fonts.py: Latin-1 subset, only the weights and features the site uses).
// All three use `optional`: the preloaded file is used when it arrives within the block
// period, otherwise the metric-matched fallback stays for this visit and the real font is
// cached for the next one. That removes every font-swap layout shift (headline reflow
// pushing the page, pill rows re-wrapping).
const bricolage = localFont({
  src: "./fonts/bricolage-grotesque.woff2",
  weight: "600 700",
  display: "optional",
  variable: "--font-bricolage",
  fallback: ["Georgia", "serif"],
});

const instrument = localFont({
  src: "./fonts/instrument-sans.woff2",
  weight: "400 700",
  display: "optional",
  variable: "--font-instrument",
  fallback: ["ui-sans-serif", "sans-serif"],
});

// Mono is only used for small labels: not preloaded, so its file doesn't compete with the CSS
// and the headline fonts for bandwidth before the first paint.
const jetbrains = localFont({
  src: "./fonts/jetbrains-mono.woff2",
  weight: "400 700",
  display: "optional",
  preload: false,
  variable: "--font-jetbrains",
  adjustFontFallback: false,
  fallback: ["ui-monospace", "monospace"],
});

const TITLE = `${SITE_NAME} — ${SITE_TAGLINE}`;

// Search Console / Bing Webmaster ownership tags, inlined at build time; omitted when unset.
const GSC_VERIFICATION = process.env.NEXT_PUBLIC_GSC_VERIFICATION || "";
const BING_VERIFICATION = process.env.NEXT_PUBLIC_BING_VERIFICATION || "";
const verification: Metadata["verification"] =
  GSC_VERIFICATION || BING_VERIFICATION
    ? {
        ...(GSC_VERIFICATION ? { google: GSC_VERIFICATION } : {}),
        ...(BING_VERIFICATION ? { other: { "msvalidate.01": BING_VERIFICATION } } : {}),
      }
    : undefined;

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: SITE_NAME,
  title: {
    default: TITLE,
    template: `%s · ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  openGraph: {
    title: TITLE,
    description: SITE_DESCRIPTION,
    type: "website",
    url: "/",
    siteName: SITE_NAME,
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: SITE_DESCRIPTION,
  },
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/apple-icon", sizes: "180x180", type: "image/png" }],
  },
  manifest: "/manifest.webmanifest",
  category: "technology",
  ...(verification ? { verification } : {}),
};

export const viewport: Viewport = {
  themeColor: "#0c0a09",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${bricolage.variable} ${instrument.variable} ${jetbrains.variable}`}>
      <body>
        {children}
        {/* GA4 + Clarity + consent; absent from the page when neither id is configured. */}
        {ANALYTICS_ENABLED ? <Analytics /> : null}
        {/* Site assistant: client-only island, renders nothing on the server. */}
        <AssistantBubble />
      </body>
    </html>
  );
}
