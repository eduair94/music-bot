import { alternatives, alternativesCheckedOn } from "@/data/alternatives";
import { commandDocs } from "@/data/commandDocs";
import { SITE_URL } from "@/lib/site";
import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  // The alternative pages carry their own "checked on" date; a lastmod that moves on every deploy
  // teaches Google to ignore it.
  const alternativesModified = new Date(`${alternativesCheckedOn}T00:00:00Z`);
  return [
    { url: `${SITE_URL}/`, lastModified, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE_URL}/commands`, lastModified, changeFrequency: "weekly", priority: 0.8 },
    ...commandDocs.map((doc) => ({
      url: `${SITE_URL}/commands/${doc.slug}`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
    { url: `${SITE_URL}/install`, lastModified, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/compare`, lastModified, changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE_URL}/alternatives`, lastModified: alternativesModified, changeFrequency: "monthly", priority: 0.6 },
    ...alternatives.map((alt) => ({
      url: `${SITE_URL}/alternatives/${alt.slug}`,
      lastModified: alternativesModified,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
    { url: `${SITE_URL}/status`, lastModified, changeFrequency: "always", priority: 0.5 },
    { url: `${SITE_URL}/assistant`, lastModified, changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE_URL}/privacy`, lastModified, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE_URL}/terms`, lastModified, changeFrequency: "yearly", priority: 0.3 },
  ];
}
