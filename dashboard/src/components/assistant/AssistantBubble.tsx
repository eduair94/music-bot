"use client";

/**
 * The site assistant's island in the root layout. It renders nothing on the
 * server and nothing until the visitor first interacts (or 8 s after load,
 * see lib/engaged.ts); then it loads the bubble
 * (AssistantDock) as its own chunk. That keeps the assistant out of every
 * page's first-load JavaScript: this file, WidgetBoundary and the open-event
 * name (openEvent.ts) are all the root layout ships. Any failure below stays
 * in the boundary: the bubble goes, the page stays.
 */

import { lazy, Suspense, useEffect, useState } from "react";
import { onEngaged } from "@/lib/engaged";
import { ASSISTANT_OPEN_EVENT } from "./openEvent";
import { failedModule, WidgetBoundary } from "./WidgetBoundary";

const AssistantDock = lazy(() => import("./AssistantDock").catch(failedModule));

export default function AssistantBubble() {
  const [ready, setReady] = useState(false);
  // Bumped by each ASSISTANT_OPEN_EVENT; the dock opens its panel when it changes.
  const [openRequest, setOpenRequest] = useState(0);

  useEffect(() => onEngaged(() => setReady(true)), []);

  // Asked to open before the browser went idle: mount the dock now, it opens once loaded.
  useEffect(() => {
    const onOpen = () => {
      setReady(true);
      setOpenRequest((n) => n + 1);
    };
    window.addEventListener(ASSISTANT_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(ASSISTANT_OPEN_EVENT, onOpen);
  }, []);

  if (!ready) return null;
  return (
    <WidgetBoundary>
      <Suspense fallback={null}>
        <AssistantDock openRequest={openRequest} />
      </Suspense>
    </WidgetBoundary>
  );
}
