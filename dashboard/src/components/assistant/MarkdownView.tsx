"use client";

import { useLocale } from "next-intl";
import Link from "next/link";
import { Fragment, useMemo, type MouseEvent, type ReactNode } from "react";
import { inLocale } from "./localePath";
import { parseMarkdown, type MdInline } from "./markdown";

interface MarkdownProps {
  /** The assistant's answer, Markdown subset (see markdown.ts). */
  text: string;
  /** `window.location.origin`: links are anchors only when they stay on it. */
  origin: string;
  /** Called when a link inside the answer is followed (e.g. to collapse the sheet on a phone). */
  onNavigate?: (path: string) => void;
  className?: string;
}

/**
 * Renders an answer as React elements. Nothing here sets HTML from a string:
 * text goes through React's escaping, and a link is a `next/link` only when
 * `parseMarkdown` found a same-origin path.
 */
export function Markdown({ text, origin, onNavigate, className }: MarkdownProps) {
  const locale = useLocale();
  const blocks = useMemo(() => parseMarkdown(text, origin), [text, origin]);

  const inline = (nodes: MdInline[]): ReactNode =>
    nodes.map((node, i) => {
      switch (node.t) {
        case "text":
          return <Fragment key={i}>{node.v}</Fragment>;
        case "b":
          return <strong key={i}>{inline(node.c)}</strong>;
        case "i":
          return <em key={i}>{inline(node.c)}</em>;
        case "code":
          return (
            <code key={i} className="rounded bg-[rgba(127,127,127,0.18)] px-1 py-px font-mono text-[0.9em]">
              {node.v}
            </code>
          );
        case "link": {
          // The model writes site-map paths; the link opens the page in this page's language.
          const href = inLocale(locale, node.href);
          return (
            <Link
              key={i}
              href={href}
              className="underline underline-offset-2"
              onClick={(e: MouseEvent<HTMLAnchorElement>) => {
                // A new tab or window is the browser's business; only an ordinary click means "we moved".
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                onNavigate?.(href);
              }}
            >
              {inline(node.c)}
            </Link>
          );
        }
      }
    });

  return (
    <div className={["space-y-2 [overflow-wrap:anywhere]", className].filter(Boolean).join(" ")}>
      {blocks.map((block, i) => {
        if (block.t === "p") {
          return (
            <p key={i} className="whitespace-pre-line">
              {inline(block.c)}
            </p>
          );
        }
        const List = block.t;
        return (
          <List key={i} className={block.t === "ul" ? "list-disc space-y-0.5 pl-5" : "list-decimal space-y-0.5 pl-5"}>
            {block.items.map((item, j) => (
              <li key={j}>{inline(item)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
