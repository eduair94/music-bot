"use client";

import { ReleasesScreen } from "@/components/fest/releases/ReleasesScreen";

/** Artist release alerts. `demo` swaps the API for in-memory fixtures (demo mode without a session). */
export function ReleasesClient({ demo = false }: { demo?: boolean }) {
  return <ReleasesScreen demo={demo} />;
}
