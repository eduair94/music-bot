"use client";

import { useEffect, useState } from "react";

/** Server time, refreshed every `everyMs` while `running` (timers and countdowns). */
export function useClock(serverNow: () => number, running: boolean, everyMs = 200): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    setNow(serverNow());
    if (!running) return;
    const timer = setInterval(() => setNow(serverNow()), everyMs);
    return () => clearInterval(timer);
  }, [serverNow, running, everyMs]);
  return now;
}
