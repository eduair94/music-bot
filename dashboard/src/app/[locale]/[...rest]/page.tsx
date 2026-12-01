import { notFound } from "next/navigation";

/** Unknown paths render the localized [locale]/not-found page. */
export default function CatchAll() {
  notFound();
}
