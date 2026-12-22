import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // tsconfig's "@/*" path, so a component can be tested with the imports it has.
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // tsconfig keeps "jsx": "preserve" for Next; compile components the way Next
  // does (automatic runtime) so tests can render them without importing React.
  esbuild: { jsx: "automatic" },
  test: {
    // next-auth's ESM build imports "next/server" without an extension, which
    // Node's resolver rejects; letting Vite transform it resolves the import.
    server: { deps: { inline: ["next-auth"] } },
  },
});
