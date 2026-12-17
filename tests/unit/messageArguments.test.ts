import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// A message called without a value its text asks for is sent with
// "undefined" in it (`/playlists add` answered "No results found for
// undefined"). The compiler cannot see that: the text lives in a JSON file.

const ROOT = path.resolve(__dirname, "../..");
const FOLDERS = ["commands", "services", "structs", "utils", "shared", "modules"];
const english = JSON.parse(fs.readFileSync(path.join(ROOT, "locales/en.json"), "utf8"));

const textOf = (key: string): unknown => key.split(".").reduce<any>((node, part) => node?.[part], english);
const placeholdersOf = (text: string) => [...text.matchAll(/\{(\w+)(?:,[^}]*)?\}/g)].map((match) => match[1]);

function sourceFiles(folder: string): string[] {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(file);
    return file.endsWith(".ts") && !file.endsWith(".d.ts") ? [file] : [];
  });
}

/** Every `__mf("key", { ... })` in a file whose key and argument names can be read from the source. */
function messageCalls(file: string): Array<{ where: string; key: string; given: string[] }> {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const calls: Array<{ where: string; key: string; given: string[] }> = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "__mf") {
      const [key, values] = node.arguments;
      // A key built at run time, or values spread from elsewhere, cannot be checked here.
      if (key && ts.isStringLiteral(key) && values && ts.isObjectLiteralExpression(values) && !values.properties.some(ts.isSpreadAssignment)) {
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        calls.push({
          where: `${path.relative(ROOT, file).replace(/\\/g, "/")}:${line}`,
          key: key.text,
          given: values.properties.map((property) => property.name?.getText(source) ?? "")
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

describe("messages with values in them", () => {
  const calls = FOLDERS.flatMap((folder) => sourceFiles(path.join(ROOT, folder))).flatMap(messageCalls);

  it("finds the bot's messages", () => {
    expect(calls.length).toBeGreaterThan(300);
  });

  it("are given every value their English text asks for", () => {
    const short = calls.flatMap(({ where, key, given }) => {
      const text = textOf(key);
      if (typeof text !== "string") return [`${where}: "${key}" is not in locales/en.json`];
      const missing = placeholdersOf(text).filter((name) => !given.includes(name));
      return missing.length ? [`${where}: "${key}" needs {${missing.join("}, {")}}`] : [];
    });

    expect(short).toEqual([]);
  });
});
