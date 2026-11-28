"use client";

/**
 * Keeps an assistant failure inside the assistant. A chunk that is gone after
 * a deploy, or a render error anywhere in the bubble, panel or messages, would
 * otherwise rise to Next's root error screen and replace the whole page. Here
 * it shows `fallback` (nothing by default: the bubble just disappears) and logs
 * the error's name only, never props or message text.
 */

import { Component, type ReactNode } from "react";

interface WidgetBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
}

export class WidgetBoundary extends Component<WidgetBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.warn(`[assistant] hidden after an error: ${error instanceof Error ? error.name : "unknown"}`);
  }

  render(): ReactNode {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}

/**
 * For a lazy loader's `.catch`: a module whose component rethrows the load
 * error while rendering, so the failure lands in the WidgetBoundary above it
 * (with its real name, e.g. ChunkLoadError) instead of floating free.
 */
export function failedModule(error: unknown): { default: () => never } {
  return {
    default: function AssistantLoadFailed(): never {
      throw error;
    },
  };
}
