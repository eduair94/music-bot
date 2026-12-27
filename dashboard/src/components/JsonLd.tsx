/** Structured data as one schema.org object: several things about a page go in its "@graph". */
export interface StructuredData {
  "@context": string;
  [property: string]: unknown;
}

/** A page's structured data, for search engines. */
export function JsonLd({ data }: { data: StructuredData }) {
  // Escaped so a "<" in copy can never close the script tag.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
