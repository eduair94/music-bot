import NotFoundView from "@/components/common/NotFoundView";
import copy from "../../messages/en/notFound.json";

/**
 * Paths the locale middleware never sees (they contain a dot) end up here,
 * outside [locale], so this page renders its own <html> in English.
 */
export default function GlobalNotFound() {
  return (
    <html lang="en">
      <body>
        <NotFoundView copy={copy} />
      </body>
    </html>
  );
}
