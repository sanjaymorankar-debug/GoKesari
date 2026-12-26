import { jsonLdText, type JsonLdNode } from "@/lib/structured-data";

/** Structured data for search engines (docs/seo-2026-12); nothing is shown on the page. */
export function JsonLd({ nodes }: { nodes: readonly (JsonLdNode | null)[] }) {
  const real = nodes.filter((n): n is JsonLdNode => n !== null);
  if (real.length === 0) return null;
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(real) }} />;
}
