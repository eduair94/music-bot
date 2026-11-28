"use client";

/**
 * The site assistant's island in the root layout. It renders nothing on the
 * server and nothing until the browser is idle; then it loads the bubble
 * (AssistantDock) as its own chunk. That keeps the assistant out of every
 * page's first-load JavaScript: this file is all the root layout ships.
 */

import { lazy, Suspense, useEffect, useState } from "react";

const AssistantDock = lazy(() => import("./AssistantDock"));

export default function AssistantBubble() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(() => setReady(true), { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(() => setReady(true), 1500);
    return () => clearTimeout(timer);
  }, []);

  if (!ready) return null;
  return (
    <Suspense fallback={null}>
      <AssistantDock />
    </Suspense>
  );
}
