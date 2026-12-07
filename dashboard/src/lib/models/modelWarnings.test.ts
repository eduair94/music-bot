import fs from "fs";
import path from "path";
import { expect, it, vi } from "vitest";

// Same guard as the bot's tests/unit/modelWarnings.test.ts: a schema that keeps
// a field named like a Mongoose document method says so, and any other
// "reserved schema pathname" warning is a new field that needs a look.
it("defines every model without a reserved-pathname warning", async () => {
  const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);

  for (const file of fs.readdirSync(__dirname).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    await import(path.join(__dirname, file));
  }

  const reserved = warn.mock.calls.map(([message]) => String(message)).filter((m) => m.includes("reserved schema pathname"));
  warn.mockRestore();
  expect(reserved).toEqual([]);
}, 120_000);
