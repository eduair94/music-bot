export { auth as middleware } from "@/auth";

export const config = {
  matcher: [
    /*
     * Run the auth middleware on everything except:
     * - api/auth (Auth.js routes), api/public (unauthenticated stats)
     * - _next/static, _next/image, files with an extension (static assets)
     * - login
     * - public marketing pages (and /assistant, /alternatives), which are prerendered and never read a session
     */
    "/((?!api/auth|api/public|_next/static|_next/image|favicon.ico|.*\\..*|login|commands|install|privacy|terms|invite|support|status|assistant|alternatives|opengraph-image|apple-icon|$).*)",
  ],
};
