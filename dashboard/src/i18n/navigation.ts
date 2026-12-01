import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing";

/**
 * Locale-aware drop-ins for next/link and next/navigation: `<Link href="/install">`
 * renders /es/install on Spanish pages, and usePathname() returns the path without
 * the locale prefix. Use these for every internal link and redirect.
 */
export const { Link, redirect, usePathname, useRouter, getPathname } = createNavigation(routing);
