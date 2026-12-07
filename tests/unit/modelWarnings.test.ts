import fs from "fs";
import path from "path";
import { expect, it, vi } from "vitest";

// Mongoose warns at startup about schema paths that shadow its own document
// methods ("`listeners` is a reserved schema pathname"). A schema that keeps
// such a field on purpose says so (suppressReservedKeysWarning), so a warning
// here means a new field needs a look, not that the log has noise to ignore.
it("defines every model without a reserved-pathname warning", async () => {
  const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
  const dir = path.join(__dirname, "..", "..", "models");

  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    await import(path.join(dir, file));
  }

  const reserved = warn.mock.calls.map(([message]) => String(message)).filter((m) => m.includes("reserved schema pathname"));
  warn.mockRestore();
  expect(reserved).toEqual([]);
}, 120_000);
