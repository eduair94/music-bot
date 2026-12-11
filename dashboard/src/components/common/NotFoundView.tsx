import { FestMark } from "@/components/fest/FestMark";
import Link from "next/link";

export type NotFoundCopy = { label: string; body: string; home: string; commands: string };

/**
 * The 404 screen, printed as a wayfinding sign on the bill; `prefix` is "" for
 * English or "/es" etc., so its links stay in the visitor's language.
 */
export default function NotFoundView({ copy, prefix = "" }: { copy: NotFoundCopy; prefix?: string }) {
  return (
    <div className="fest site flex items-center justify-center px-4 py-16">
      <div className="relative w-full max-w-xl border-2 border-ink bg-paper px-6 pb-8 pt-10 text-center sm:px-10">
        <span className="absolute -inset-x-0.5 -top-0.5 h-2.5 bg-stage-1" aria-hidden="true" />
        <div className="flex justify-center">
          <FestMark size={40} />
        </div>
        <h1 className="bill mt-6 text-[clamp(6rem,22vw,10rem)] leading-[0.8]">404</h1>
        <p className="bill mt-4 text-[clamp(1.75rem,5vw,2.5rem)]">{copy.label}</p>
        <p className="mx-auto mt-4 max-w-md leading-relaxed text-ink-2">{copy.body}</p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Link
            href={prefix || "/"}
            className="inline-flex min-h-12 items-center justify-center rounded-[4px] bg-ink px-7 font-semibold text-stock transition-colors hover:bg-ink-2"
          >
            {copy.home}
          </Link>
          <Link
            href={`${prefix}/commands`}
            className="inline-flex min-h-12 items-center justify-center rounded-[4px] border border-ink px-7 font-semibold text-ink transition-colors hover:bg-ink hover:text-stock"
          >
            {copy.commands}
          </Link>
        </div>
      </div>
    </div>
  );
}
