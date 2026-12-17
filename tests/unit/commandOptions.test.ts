import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// A command that reads an option its builder does not define gets null, or
// throws when it asks for the option as required: `/user` kept branches for
// subcommands removed months before, reading options nobody could send.
// The compiler cannot see that: option names are strings on both sides.

const COMMANDS = path.resolve(__dirname, "../../commands");
const READERS = new Set([
  "get", "getString", "getInteger", "getNumber", "getBoolean", "getUser", "getMember", "getChannel", "getRole",
  "getAttachment", "getMentionable"
]);

/** The option names a command file defines (`setName`) and the ones it reads from `interaction.options`. */
function optionsOf(file: string): { defined: Set<string>; read: Array<{ name: string; line: number }> } {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const defined = new Set<string>();
  const read: Array<{ name: string; line: number }> = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const [first] = node.arguments;
      const name = first && ts.isStringLiteral(first) ? first.text : null;
      if (name && method === "setName") defined.add(name);
      if (name && READERS.has(method) && /options$/.test(node.expression.expression.getText(source))) {
        read.push({ name, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { defined, read };
}

describe("the options a slash command reads", () => {
  // commands/*.ts and every feature module's modules/<name>/commands/*.ts.
  const MODULES_DIR = path.join(COMMANDS, "..", "modules");
  const dirs = [
    COMMANDS,
    ...fs
      .readdirSync(MODULES_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(MODULES_DIR, entry.name, "commands")))
      .map((entry) => path.join(MODULES_DIR, entry.name, "commands"))
  ];
  const commands = dirs.flatMap((dir) =>
    fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => ({ name: path.relative(path.join(COMMANDS, ".."), path.join(dir, name)).replace(/\\/g, "/"), ...optionsOf(path.join(dir, name)) }))
  );

  it("are found in the command files", () => {
    expect(commands.flatMap((command) => command.read).length).toBeGreaterThan(80);
  });

  it("are all defined by the command's own builder", () => {
    const unknown = commands.flatMap(({ name, defined, read }) =>
      read.filter((option) => !defined.has(option.name)).map((option) => `${name}:${option.line}: "${option.name}" is not an option of this command`)
    );

    expect(unknown).toEqual([]);
  });
});
