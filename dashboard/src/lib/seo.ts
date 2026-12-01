/**
 * Social-card metadata for pages that set their own Open Graph title.
 *
 * A page's `openGraph` replaces the root layout's object instead of merging
 * with it, and the file-based `app/opengraph-image` is only attached where the
 * page doesn't override it, so every page that sets `openGraph` lost its
 * og:image, and its Twitter card kept the home page's title. `social()` puts
 * both back with the shared image.
 */

import { isLocale, LOCALE_INFO } from "@/i18n/locales";
import type { Metadata } from "next";
import { SITE_NAME, SITE_TAGLINE } from "./site";

export const OG_IMAGE = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  type: "image/png",
  alt: `${SITE_NAME} — ${SITE_TAGLINE}`,
};

interface SocialInput {
  title: string;
  description: string;
  /** Path of the page, e.g. "/commands". */
  url: string;
  type?: "website" | "article";
  /** Page language; sets og:locale (default English). */
  locale?: string;
}

export function social({ title, description, url, type = "website", locale }: SocialInput): Pick<Metadata, "openGraph" | "twitter"> {
  return {
    openGraph: { title, description, url, type, siteName: SITE_NAME, locale: LOCALE_INFO[isLocale(locale) ? locale : "en"].og, images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", title, description, images: [OG_IMAGE] },
  };
}
