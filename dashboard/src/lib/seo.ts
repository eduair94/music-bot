/**
 * Social-card metadata for pages that set their own Open Graph title.
 *
 * A page's `openGraph` replaces the root layout's object instead of merging
 * with it, and the file-based `app/opengraph-image` is only attached where the
 * page doesn't override it, so every page that sets `openGraph` lost its
 * og:image, and its Twitter card kept the home page's title. `social()` puts
 * both back with the shared image.
 */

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
}

export function social({ title, description, url, type = "website" }: SocialInput): Pick<Metadata, "openGraph" | "twitter"> {
  return {
    openGraph: { title, description, url, type, siteName: SITE_NAME, locale: "en_US", images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", title, description, images: [OG_IMAGE] },
  };
}
