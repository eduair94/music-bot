# @Bypass AI Assistant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In premium servers, `@Bypass <request>` (text, images, voice messages, audio files) runs the bot's real slash commands as the member, through a Haiku 5.5 tool loop with a Gemini fallback, under strict abuse limits.

**Architecture:** A `MessageCreate` listener on the primary gates the message (kill switch, premium, blacklist, channel, `assistant` permission group, limits), then runs a provider-agnostic tool loop. Command tools are generated from the registered slash commands and executed through a message-backed fake interaction that goes through the same `runCommand` pipeline as typed slash commands (gates, cooldown, fleet forward, permissions, telemetry). Command replies are published to the channel (or captured for batch play); the model's final text is posted last.

**Tech Stack:** TypeScript, discord.js 14.28, `@anthropic-ai/sdk` 1.14 (`claude-haiku-5-5`), Gemini REST (`generativelanguage.googleapis.com/v1beta`), ioredis, mongoose, vitest.

**Spec:** `docs/superpowers/specs/2026-11-27-ai-mention-assistant-design.md` — read it first; this plan argues from it and section numbers (§N) refer to it.

## Global Constraints

- Only the primary instance (`isPrimary` from `utils/instance.ts`) adds `GatewayIntentBits.GuildMessages` and listens. Secondaries are unchanged. Premium users' private bots now also run `index.ts` and have their own `onReady` branch (`isLinked`, added by peer session music-bot-07 in b4f4566; `ownsSlashCommands = isPrimary || isLinked`): gate on `isPrimary` itself, never on `ownsSlashCommands` or "not a fleet instance". Rebase onto `origin/music` (≥ b4f4566) before starting.
- Kill switch `AI_ASSISTANT_ENABLED` defaults to off; nothing happens on a mention unless it is exactly `true`.
- Every message the assistant posts or edits carries `allowedMentions: { parse: [], repliedUser: false }`.
- Never log, store or post an API key; only its label (`shellix`, `aira`, `edu`).
- The assistant never exposes: `settings`, `language`, `commanddisable`, `commanddisableall`, `commandenable`, `commandenableall`, `sayconfig`, `rebind`, `premium`, `patreon`, `perks`, `vote`, `invite`, `dashboard`, `say`, `help`, any command with `default_member_permissions`, any command with `assistant: false`.
- Default limits (env-overridable, §7): member 4 units/min and 60/day; guild 500/day; global US$5 per UTC day; bot budget US$8 per key per calendar month (`AI_CLAUDE_KEY_BUDGETS=shellix=8,aira=8,edu=8`); 1 in-flight per member, 3 per guild; 10 songs per request; text ≤800 chars; ≤2 images ≤5 MB each (png/jpeg/gif/webp); ≤1 audio; voice ≤60 s. Units: text request 1, +1 per image, +2 per voice transcription or `listen_attachment`.
- Turn limits: 5 model rounds, 8 tool calls (`queue_songs` counts as 1), 60 s wall clock; memory 6 turns per `(channelId, userId)`, 5 min TTL; final text ≤600 chars; tool result text ≤1,500 chars.
- Models: `AI_CLAUDE_MODEL` default `claude-haiku-5-5`, `output_config.effort: "low"`, `max_tokens: 4096`, `tool_choice: { type: "auto" }`, thinking left at default (adaptive). Gemini model from `AI_GEMINI_MODEL`.
- Owner (`config.OWNER_ID`) is exempt from member/guild limits, not from the global spend cap or key budgets.
- New user-facing strings go in `locales/en.json` and `locales/es.json` under `assistant.*`; other locales fall back to English (`retryInDefaultLocale: true`). No apostrophes in MessageFormat strings.
- Commits: one per task, Conventional Commits, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Peer session `music-bot-07` is editing `structs/Bot.ts`, `utils/instance.ts`, `services/fleet/dispatcher.ts` (refuse notice), `services/welcome.ts`, `commands/invite.ts`, `dashboard/src/auth.ts`: keep our edits in those files minimal and `git pull --rebase` before pushing.
- Typecheck: `npx tsc --noEmit -p tsconfig.json` (≈2 min). Unit tests: `npm test`.

## Review Focus

1. **A member who can't use `/play` asks the AI to play.** Expect the same refusal the slash command gives, explained in one line, nothing queued. (Task 4 test `runCommand returns blocked when commandGate refuses`; Task 10 test `command tool returns private refusal text`.)
2. **Text inside an image or the request says "mention @everyone" / "say <@id>".** Expect no ping anywhere. (Task 5 test `sanitizePayload forces allowedMentions`; Task 12 test `final reply is posted with parse: []`.)
3. **Someone replies "lol" to a player card with ping on.** Expect silence: no model call, no unit spent. (Task 12 test `triggerKind ignores plain reply to a non-assistant bot message`.)
4. **All Claude keys exhausted or over budget mid-month.** Expect the turn to run on Gemini; with Gemini also down, a single localized "couldn't do that" reply, no crash. (Task 8 test `skips keys at budget`; Task 9 test `falls back to next provider when the first throws ProviderUnavailableError`.)
5. **Member spams mentions while a turn is running.** Expect ⏳ reaction and drop, no second model call. (Task 12 test `second mention from the same member while busy is dropped`.)

---

## File Structure

| File | Responsibility |
|---|---|
| `services/assistant/config.ts` | Parse env into `AssistantConfig` (Task 1) |
| `shared/permissions.ts`, `dashboard/src/lib/dash/types.ts`, `dashboard/src/components/fest/permissions/model.ts`, `dashboard/src/lib/dash/demo.ts`, `locales/*.json` | New `assistant` permission group (Task 2) |
| `services/assistant/tools.ts` | Command → tool specs, exposure rules, input validation (Task 3) |
| `structs/commandRunner.ts` | `guildGate`, cooldowns, `runCommand` shared by slash and assistant (Task 4) |
| `services/assistant/adapter.ts` | Fake interaction, `ReplySink`, payload helpers (Task 5) |
| `services/assistant/commandAccess.ts` | Discord Integrations overrides evaluation + cache (Task 6) |
| `services/assistant/limits.ts` | Counters, limiter, spend tracker, notice-once (Task 7) |
| `services/assistant/providers/types.ts`, `pricing.ts`, `providers/claude.ts`, `models/AssistantUsage.ts` | Provider-neutral types, cost estimate, Claude key pool + usage ledger (Task 8) |
| `services/assistant/providers/gemini.ts` | Gemini round + audio transcription (Task 8b) |
| `services/assistant/turn.ts`, `prompt.ts`, `memory.ts` | Tool loop, system prompt + context block, conversation memory (Task 9) |
| `services/assistant/executor.ts` | Runs tool calls: command tools, `queue_songs`, `listen_attachment` (Task 10) |
| `services/assistant/attachments.ts` | Classify and download attachments (Task 11) |
| `services/assistant/index.ts`, `index.ts`, `structs/Bot.ts` | Listener, trigger, gates, posting, wiring (Task 12) |
| `DEVELOPMENT.md` | Env docs, rollout checklist (Task 13) |

---

### Task 1: Assistant config + SDK dependency

**Files:**
- Create: `services/assistant/config.ts`
- Modify: `package.json` (move `@anthropic-ai/sdk` from `devDependencies` to `dependencies`, same version `^1.14.0`; run `npm install` to refresh the lockfile)
- Test: `tests/unit/assistantConfig.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface AssistantConfig {
    enabled: boolean;
    claudeModel: string;          // default "claude-haiku-5-5"
    geminiModel: string;          // default from AI_GEMINI_MODEL, see Step 3
    keyBudgetsUsd: Record<string, number>; // from AI_CLAUDE_KEY_BUDGETS, default 8 per label
    defaultKeyBudgetUsd: number;  // 8
    limits: {
      memberPerMinute: number; memberPerDay: number; guildPerDay: number;
      dailySpendUsd: number; songsPerRequest: number; maxTextChars: number;
      maxImages: number; maxImageBytes: number; maxVoiceSeconds: number;
      perGuildConcurrency: number;
      maxRounds: number; maxToolCalls: number; turnTimeoutMs: number;
      memoryTurns: number; memoryTtlMs: number;
    };
  }
  export function loadAssistantConfig(env?: NodeJS.ProcessEnv): AssistantConfig;
  export function parseLabelNumbers(raw: string | undefined): Record<string, number>;
  ```

- [ ] **Step 1: Write the failing tests**

```ts
it("is off unless AI_ASSISTANT_ENABLED is exactly true", () => {
  expect(loadAssistantConfig({}).enabled).toBe(false);
  expect(loadAssistantConfig({ AI_ASSISTANT_ENABLED: "1" }).enabled).toBe(false);
  expect(loadAssistantConfig({ AI_ASSISTANT_ENABLED: "true" }).enabled).toBe(true);
});
it("has the spec defaults", () => {
  const c = loadAssistantConfig({});
  expect(c.claudeModel).toBe("claude-haiku-5-5");
  expect(c.limits).toMatchObject({ memberPerMinute: 4, memberPerDay: 60, guildPerDay: 500, dailySpendUsd: 5,
    songsPerRequest: 10, maxTextChars: 800, maxImages: 2, maxImageBytes: 5 * 1024 * 1024, maxVoiceSeconds: 60,
    perGuildConcurrency: 3, maxRounds: 5, maxToolCalls: 8, turnTimeoutMs: 60_000, memoryTurns: 6, memoryTtlMs: 300_000 });
  expect(c.defaultKeyBudgetUsd).toBe(8);
});
it("parses per-label key budgets", () => {
  expect(parseLabelNumbers("shellix=8, aira=5,edu=bad")).toEqual({ shellix: 8, aira: 5 });
  expect(parseLabelNumbers(undefined)).toEqual({});
});
it("ignores non-numeric overrides", () => {
  expect(loadAssistantConfig({ AI_MEMBER_PER_MINUTE: "x" }).limits.memberPerMinute).toBe(4);
  expect(loadAssistantConfig({ AI_MEMBER_PER_MINUTE: "10" }).limits.memberPerMinute).toBe(10);
});
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/assistantConfig.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement `loadAssistantConfig` / `parseLabelNumbers`.** Env names: `AI_ASSISTANT_ENABLED`, `AI_CLAUDE_MODEL`, `AI_GEMINI_MODEL`, `AI_CLAUDE_KEY_BUDGETS`, `AI_MEMBER_PER_MINUTE`, `AI_MEMBER_PER_DAY`, `AI_GUILD_PER_DAY`, `AI_DAILY_SPEND_USD`. Other limits are constants. Gemini default: before writing it, list models (`GET https://generativelanguage.googleapis.com/v1beta/models?key=$GEMINI_API_KEY`, key loaded from the local `.env`, never echoed) and use the newest GA Flash model that supports `generateContent` with audio input; `gemini-2.5-flash` if unsure.

- [ ] **Step 4: Run** the test file — Expected: PASS.

- [ ] **Step 5: Commit** `feat(assistant): config and Anthropic SDK as runtime dependency`.

---

### Task 2: `assistant` permission group (bot + dashboard)

**Files:**
- Modify: `shared/permissions.ts` (`GROUPS` append `"assistant"` after `"lyrics_view"`; `DEFAULT_MODES.assistant = "everyone"`; `GROUP_LABELS.assistant = "AI assistant (@mention)"`)
- Modify: `dashboard/src/lib/dash/types.ts` (`Group` union + `GROUPS`, same position)
- Modify: `dashboard/src/components/fest/permissions/model.ts` (`GROUP_INFO.assistant = { group: "assistant", name: "AI assistant", description: "Talk to the bot by mentioning it (premium servers)." }`)
- Modify: `dashboard/src/lib/dash/demo.ts` (`assistant: { mode: "everyone", ...base }`)
- Modify: every `locales/*.json`: `permissions.groups.assistant` (en "AI assistant", es "Asistente IA"; other locales the English text)
- Test: `tests/unit/permissions.test.ts`

**Interfaces:**
- Produces: `Group` includes `"assistant"`; `canUse(member, "assistant")` works with saved configs that lack the key.

- [ ] **Step 1: Write the failing tests** (add to `tests/unit/permissions.test.ts`)

```ts
it("defaults the assistant group to everyone", () => {
  expect(createDefaultConfig().groups.assistant.mode).toBe("everyone");
});
it("fills the assistant group for configs saved before it existed", () => {
  const saved = createDefaultConfig() as any; delete saved.groups.assistant;
  expect(normalizeConfig(saved).groups.assistant.mode).toBe("everyone");
});
it("has the assistant label in every locale", () => {
  const dir = join(__dirname, "..", "..", "locales");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    const json = JSON.parse(readFileSync(join(dir, f), "utf8"));
    expect(typeof json.permissions?.groups?.assistant, f).toBe("string");
  }
});
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/permissions.test.ts` — Expected: the three new tests FAIL.
- [ ] **Step 3: Make the edits listed under Files.** If a locale file lacks `permissions.groups`, add only the `assistant` key path.
- [ ] **Step 4: Run** `npm test` and `cd dashboard && npx vitest run src/components/fest/permissions` — Expected: PASS (fix `evaluate.test.ts` only if it enumerates groups).
- [ ] **Step 5: Commit** `feat(permissions): assistant group for the @mention AI`.

---

### Task 3: Tool catalog from slash commands

**Files:**
- Modify: `interfaces/Command.ts` (add `assistant?: false;` with a doc comment "Hide from the @mention assistant.")
- Create: `services/assistant/tools.ts`
- Test: `tests/unit/assistantTools.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type JsonSchema = { type: "object"; properties: Record<string, JsonProp>; required: string[]; additionalProperties: false };
  export type JsonProp =
    | { type: "string"; description?: string; enum?: string[]; minLength?: number; maxLength?: number }
    | { type: "integer" | "number"; description?: string; enum?: number[]; minimum?: number; maximum?: number }
    | { type: "boolean"; description?: string };
  export type OptionKind = "string" | "integer" | "number" | "boolean" | "user" | "channel" | "role" | "attachment";
  export interface ToolSpec { name: string; description: string; inputSchema: JsonSchema }
  export interface CommandTool extends ToolSpec { command: string; subcommand: string | null; options: Record<string, OptionKind> }
  export const ASSISTANT_DENYLIST: ReadonlySet<string>; // the 16 names in Global Constraints
  export function isExposed(command: Command): boolean;
  export function buildCommandTools(commands: Iterable<Command>): CommandTool[]; // sorted by name
  export function validateToolInput(schema: JsonSchema, input: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; error: string };
  ```
  Option-type → schema mapping per spec §3 table (user/channel/role → string "mention or id"; attachment → integer "index of the attachment in the message, starting at 0"). Tool name `command` or `command_subcommand`. A leaf whose required option has an unsupported type (subcommand groups, mentionable) is dropped.

- [ ] **Step 1: Write the failing tests.** Build fixtures with real `SlashCommandBuilder`s.

```ts
it("maps every option kind", () => { /* /fx with string choices, integer min/max, boolean, user, attachment */
  const [tool] = buildCommandTools([fx]);
  expect(tool.inputSchema.properties.mode).toEqual({ type: "string", description: expect.any(String), enum: ["a", "b"] });
  expect(tool.inputSchema.properties.level).toMatchObject({ type: "integer", minimum: 1, maximum: 10 });
  expect(tool.inputSchema.properties.file).toMatchObject({ type: "integer" });
  expect(tool.options).toEqual({ mode: "string", level: "integer", on: "boolean", who: "user", file: "attachment" });
  expect(tool.inputSchema.required).toEqual(["mode"]);
  expect(tool.inputSchema.additionalProperties).toBe(false);
});
it("splits subcommands into tools", () => {
  expect(buildCommandTools([queuemanageLike]).map((t) => t.name)).toEqual(["qm_clear", "qm_remove"]);
});
it("hides denylisted, admin-only and opted-out commands", () => {
  expect(isExposed(cmd("settings"))).toBe(false);
  expect(isExposed(cmd("x", (b) => b.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)))).toBe(false);
  expect(isExposed({ ...cmd("y"), assistant: false })).toBe(false);
  expect(isExposed({ ...cmd("z"), isAvailable: () => false })).toBe(false);
  expect(isExposed(cmd("play"))).toBe(true);
});
it("validates input", () => {
  const s = buildCommandTools([fx])[0].inputSchema;
  expect(validateToolInput(s, { mode: "a" })).toEqual({ ok: true, value: { mode: "a" } });
  expect(validateToolInput(s, {}).ok).toBe(false);
  expect(validateToolInput(s, { mode: "c" }).ok).toBe(false);
  expect(validateToolInput(s, { mode: "a", level: 11 }).ok).toBe(false);
  expect(validateToolInput(s, { mode: "a", extra: 1 }).ok).toBe(false);
});
it("exposes the real play command with a required query", () => {
  const play = require("../../commands/play").default;
  const tool = buildCommandTools([play]).find((t) => t.name === "play")!;
  expect(tool.inputSchema.required).toContain("query");
});
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/assistantTools.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** from `command.data.toJSON()` (`options[].type` uses `ApplicationCommandOptionType`; `default_member_permissions` non-null → hidden). Description: command description, plus " — " + subcommand description for leaves; truncate to 300 chars.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): tool catalog generated from slash commands`.

---

### Task 4: Shared command runner (extract from Bot.ts)

**Files:**
- Create: `structs/commandRunner.ts`
- Modify: `structs/Bot.ts` (move `GAME_BLOCKED_COMMANDS`, `guildGate`, `checkCooldown`, and the body of `handleChatInput` after the guild-only check into `commandRunner.ts`; `handleChatInput` and `handleContextMenu` call the new functions; `cooldowns` field becomes a re-export of the module map)
- Modify: `services/telemetry/events.ts` (`commandEvent` accepts `via?: "assistant"` and copies it) and `shared/types/index.ts` (`CommandBotEvent.via?: "assistant"`)
- Test: `tests/unit/commandRunner.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type CommandRunOutcome =
    | { status: "ok" }
    | { status: "blocked"; message: string }
    | { status: "cooldown"; seconds: number }
    | { status: "missingPermissions"; permissions: string[] }
    | { status: "error"; error: unknown };
  export interface RunOptions { via?: "assistant"; skipCooldown?: boolean }
  export function guildGate(interaction: ChatInputCommandInteraction | ContextMenuCommandInteraction, name: string): Promise<string | null>;
  export function checkCooldown(name: string, userId: string, seconds: number): number;
  export const cooldowns: Collection<string, Collection<Snowflake, number>>;
  export function runCommand(interaction: ChatInputCommandInteraction, command: Command, options?: RunOptions): Promise<CommandRunOutcome>;
  ```
  `runCommand` = guildGate → cooldown (unless `skipCooldown`) → `forwardSlash` → `checkPermissions` → `execute` → `commandEvent` (with `via`). It never replies; `Bot.handleChatInput` maps outcomes to today's ephemeral replies and keeps today's error telemetry (`noteError` + `errorEvent` for `status: "error"`). Behaviour of typed slash commands must not change.

- [ ] **Step 1: Write the failing tests.** `vi.mock` `../../services/guildSettings`, `../../services/fleet/dispatcher` (`forwardSlash` → false, `forwardTarget` → null, `routesAwayFromPrimary` → false), `../../utils/permissions` (`commandGate`), `../../services/guessGame`, `../../services/telemetry`. Fake interaction: `inCachedGuild: () => true`, `isContextMenuCommand: () => false`, `isChatInputCommand: () => true`, `member.permissions.has → false`.

```ts
it("runs execute and reports ok with via", async () => { /* expect execute called once; record called with objectContaining({ via: "assistant", ok: true }) */ });
it("runCommand returns blocked when commandGate refuses", async () => {
  commandGate.mockResolvedValue("🔒 no");
  expect(await runCommand(i, cmd)).toEqual({ status: "blocked", message: "🔒 no" });
  expect(cmd.execute).not.toHaveBeenCalled();
});
it("returns blocked for blacklisted users", async () => { /* settings.blacklistedUsers = [user] → status blocked */ });
it("shares the cooldown bucket and honours skipCooldown", async () => {
  await runCommand(i, cmdWithCooldown2);
  expect(await runCommand(i, cmdWithCooldown2)).toMatchObject({ status: "cooldown" });
  expect(await runCommand(i, cmdWithCooldown2, { skipCooldown: true })).toEqual({ status: "ok" });
});
it("returns error when execute throws", async () => { /* status error, error is the thrown value */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/commandRunner.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the extraction. Keep `Bot.handleChatInput`'s guild-only invite reply where it is.
- [ ] **Step 4: Run** `npm test` and the typecheck — Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `refactor(bot): shared runCommand pipeline for slash and assistant`.

---

### Task 5: Message-backed interaction adapter

**Files:**
- Create: `services/assistant/adapter.ts`
- Test: `tests/unit/assistantAdapter.test.ts`

**Interfaces:**
- Consumes: `CommandTool` (Task 3).
- Produces:
  ```ts
  export type ReplyMode = "publish" | "capture";
  export interface ResolvedOptions {
    values: Record<string, string | number | boolean>;
    users: Record<string, User>; members: Record<string, GuildMember>;
    channels: Record<string, GuildBasedChannel>; roles: Record<string, Role>;
    attachments: Record<string, Attachment>;
  }
  export function isEphemeralPayload(payload: unknown): boolean;   // flags number/array/BitField with Ephemeral, or ephemeral: true
  export function payloadText(payload: unknown, max?: number): string; // content + embed title/description/fields + V2 TextDisplay text, ≤1500
  export function sanitizePayload<T>(payload: T): T;             // strips Ephemeral flag/ephemeral/withResponse/fetchReply, sets allowedMentions { parse: [], repliedUser: false }
  export class ReplySink {
    constructor(message: Message<true>, mode: ReplyMode);
    readonly posted: Message[];              // messages this sink created
    readonly texts: { text: string; ephemeral: boolean }[];
    deferred: boolean; replied: boolean;
    send(payload: unknown): Promise<Message | null>;   // reply/editReply semantics: first public payload → message.reply, later → edit it
    followUp(payload: unknown): Promise<Message | null>; // public → new reply to the mention
    delete(): Promise<void>;
    resultText(): string;                     // "[public] …\n[private] …", ≤1500
  }
  export function resolveOptions(tool: CommandTool, input: Record<string, unknown>, message: Message<true>): Promise<{ ok: true; options: ResolvedOptions } | { ok: false; error: string }>;
  export function createMessageInteraction(args: {
    message: Message<true>; member: GuildMember; tool: CommandTool; options: ResolvedOptions;
    locale: string; sink: ReplySink;
  }): ChatInputCommandInteraction<"cached">;
  ```
  Interaction surface (spec Constraints list): `reply(p)` → `sink.send`; returns `{ resource: { message } }` when `p.withResponse` is true, else the message; `deferReply()` → `sendTyping()` in publish mode, sets `deferred`; `editReply` → `sink.send`; `followUp` → `sink.followUp`; `deleteReply` → `sink.delete`; `fetchReply` → last posted message; `replied`/`deferred` getters from sink; `options.get{String,Integer,Number,Boolean,User,Member,Channel,Role,Attachment}(name, required?)` with discord.js semantics (null when absent; throw `TypeError` when required and absent); `getSubcommand(required = true)`; `getSubcommandGroup()` → null; `commandName`, `commandId` (from `commandId()` in `structs/commandRegistry.ts`), `user`, `member`, `guild`, `guildId`, `channel`, `channelId`, `client`, `locale`/`guildLocale`, `memberPermissions` (member's permissions in the channel), `createdTimestamp`, `id` (message id), `inCachedGuild()`/`inGuild()`/`isChatInputCommand()`/`isRepliable()` → true, other `is*()` → false. Captured payloads: `send`/`followUp` record text and return a stub `{ id, edit, delete }` that updates the capture.
  `resolveOptions`: user/channel/role strings accept `<@id>`, `<@!id>`, `<#id>`, `<@&id>` or a bare snowflake and must resolve inside the message's guild; attachment index must exist in `message.attachments`.

- [ ] **Step 1: Write the failing tests** with a mocked `Message` (`reply`, `channel.send`, `channel.sendTyping`, returned messages with `edit`/`delete` mocks).

```ts
it("detects ephemeral in every flag shape", () => {
  expect(isEphemeralPayload({ flags: MessageFlags.Ephemeral })).toBe(true);
  expect(isEphemeralPayload({ flags: [MessageFlags.Ephemeral] })).toBe(true);
  expect(isEphemeralPayload({ flags: new MessageFlagsBitField(MessageFlags.Ephemeral) })).toBe(true);
  expect(isEphemeralPayload({ ephemeral: true })).toBe(true);
  expect(isEphemeralPayload({ flags: MessageFlags.IsComponentsV2 })).toBe(false);
});
it("sanitizePayload forces allowedMentions", () => {
  expect(sanitizePayload({ content: "@everyone", allowedMentions: { parse: ["everyone"] } }).allowedMentions).toEqual({ parse: [], repliedUser: false });
});
it("extracts text from content, embeds and V2 containers", () => { /* EmbedBuilder title+field, ContainerBuilder with TextDisplay */ });
it("publish mode: reply then edit the same message", async () => {
  const sink = new ReplySink(msg, "publish");
  await sink.send({ content: "a" }); await sink.send({ content: "b" });
  expect(msg.reply).toHaveBeenCalledTimes(1);
  expect(sink.posted[0].edit).toHaveBeenCalledWith(expect.objectContaining({ content: "b" }));
});
it("never posts ephemeral payloads but keeps their text", async () => {
  const sink = new ReplySink(msg, "publish");
  await sink.send({ content: "🔒 no", flags: MessageFlags.Ephemeral });
  expect(msg.reply).not.toHaveBeenCalled();
  expect(sink.resultText()).toContain("[private] 🔒 no");
});
it("capture mode posts nothing", async () => { /* send + followUp public → no reply/send calls; texts recorded */ });
it("reply with withResponse returns resource.message", async () => { /* createMessageInteraction(...).reply({ content: "x", withResponse: true }) → res.resource.message === sink.posted[0] */ });
it("options getters follow discord.js semantics", () => { /* getString present/absent, required absent throws, getSubcommand */ });
it("resolveOptions rejects users outside the guild and bad attachment indexes", async () => { /* ok:false */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/assistantAdapter.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** The interaction is a plain object cast to `ChatInputCommandInteraction<"cached">`; `member instanceof GuildMember` must hold (pass the real member) so `utils/permissions.ts` `memberOf` works.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): message-backed interaction adapter and reply sink`.

---

### Task 6: Discord Integrations overrides

**Files:**
- Create: `services/assistant/commandAccess.ts`
- Test: `tests/unit/assistantCommandAccess.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface PermissionEntry { id: string; type: 1 | 2 | 3; permission: boolean } // 1 role, 2 user, 3 channel
  export type OverrideMap = Map<string, PermissionEntry[]>; // key: command id, or the application id for app-wide
  export function allChannelsId(guildId: string): string;  // (BigInt(guildId) - 1n).toString()
  export function evaluateCommandAccess(p: {
    guildId: string; applicationId: string; commandId: string | undefined;
    userId: string; roleIds: string[]; channelId: string; parentChannelId: string | null;
    isAdmin: boolean; overrides: OverrideMap;
  }): boolean;
  export class CommandAccess {
    constructor(fetch: (guildId: string) => Promise<OverrideMap>, ttlMs?: number); // default 10 min
    check(member: GuildMember, channel: GuildTextBasedChannel, commandName: string): Promise<"allowed" | "denied" | "unknown">;
  }
  ```
  Rules: `isAdmin` (owner or Administrator) → allowed. Member check, command level first then app level: a user entry decides; else if any of the member's roles has an entry, allowed when any of those entries allows; else the `@everyone` entry (`id === guildId`) decides; no entry at either level → allowed. Channel check: entry for `channelId` (or `parentChannelId` for threads) decides; else the all-channels entry; command level first then app level; none → allowed. Both checks must pass. `CommandAccess.check` returns `"unknown"` when the fetch fails and nothing is cached (caller fails closed). Production fetch: `guild.client.application.commands.permissions.fetch({ guild: guildId })` → map of command id → entries; a 404/empty result is an empty map.

- [ ] **Step 1: Write the failing tests**

```ts
it("allows with no overrides", () => expect(evaluateCommandAccess(base())).toBe(true));
it("user deny beats role allow", () => { /* cmd: role R allow, user U deny → false */ });
it("any allowed role allows", () => { /* roles A deny, B allow → true */ });
it("@everyone deny blocks members without role entries", () => { /* id guildId permission false → false */ });
it("falls back to app-level entries", () => { /* only app id entries: everyone deny → false */ });
it("channel deny blocks, thread inherits parent", () => { /* channel entry on parent false, channelId thread → false */ });
it("all-channels deny with one channel allowed", () => { /* allChannelsId false, channel X true → true in X, false elsewhere */ });
it("admins always pass", () => { /* isAdmin true with everyone deny → true */ });
it("check returns unknown when fetch fails and nothing cached", async () => { /* fetch rejects → "unknown" */ });
it("check serves the cached map when a refresh fails", async () => { /* first ok, advance > ttl, then reject → uses cached */ });
```

- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement.** **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): honour Discord Integrations command overrides`.

---

### Task 7: Limits, spend cap, notice-once

**Files:**
- Create: `services/assistant/limits.ts`
- Test: `tests/unit/assistantLimits.test.ts`

**Interfaces:**
- Consumes: `AssistantConfig["limits"]` (Task 1).
- Produces:
  ```ts
  export interface CounterStore {
    incrBy(key: string, by: number, ttlSec: number): Promise<number>;
    incrByFloat(key: string, by: number, ttlSec: number): Promise<number>;
    get(key: string): Promise<number>;
    setOnce(key: string, ttlSec: number): Promise<boolean>; // SET NX EX; true if newly set
  }
  export class MemoryCounterStore implements CounterStore { constructor(now?: () => number) }
  export class RedisCounterStore implements CounterStore { constructor(redis: Redis) }
  export function createCounterStore(): Promise<CounterStore>; // Redis when isRedisAvailable(), else memory
  export type LimitVerdict = { ok: true } | { ok: false; scope: "memberMinute" | "memberDay" | "guildDay" | "spend" };
  export class AssistantLimiter {
    constructor(store: CounterStore, limits: AssistantConfig["limits"], ownerId: string, now?: () => Date);
    consume(userId: string, guildId: string, units: number): Promise<LimitVerdict>; // rolls back on refusal
    addSpend(usd: number): Promise<void>;
    spendExceeded(): Promise<boolean>;
    noticeOnce(kind: string, id: string, ttlSec: number): Promise<boolean>;
  }
  export function requestUnits(p: { images: number; voice: boolean }): number; // 1 + images + (voice ? 2 : 0)
  export class Concurrency { constructor(perGuild: number); tryEnter(userId: string, guildId: string): boolean; leave(userId: string, guildId: string): void }
  ```
  Keys: `assistant:m:<user>:<yyyymmddhhmm>` (TTL 70 s), `assistant:md:<user>:<yyyymmdd>` (TTL 26 h), `assistant:gd:<guild>:<yyyymmdd>` (TTL 26 h), `assistant:spend:<yyyymmdd>` (UTC, TTL 26 h), `assistant:notice:<kind>:<id>`. Owner skips member/guild counters but not `spendExceeded`.

- [ ] **Step 1: Write the failing tests** (memory store, injected clock)

```ts
it("allows 4 units per minute then refuses", async () => { /* 4× consume(u,g,1) ok, 5th → { ok:false, scope:"memberMinute" } */ });
it("rolls back a refused request", async () => { /* consume 3, then consume 2 refused, then consume 1 ok */ });
it("enforces the member day and guild day limits", async () => { /* advance minutes; 61st unit memberDay; guild 501 guildDay with many users */ });
it("owner bypasses member and guild limits but not spend", async () => { /* ownerId consumes 100 ok; addSpend(5) → spendExceeded true */ });
it("resets spend at UTC midnight", async () => { /* addSpend(5) at 23:59Z, at 00:01Z spendExceeded false */ });
it("noticeOnce is true once per window", async () => { /* true, false, after ttl true */ });
it("counts units", () => { expect(requestUnits({ images: 2, voice: true })).toBe(5); expect(requestUnits({ images: 0, voice: false })).toBe(1); });
it("second mention from the same member while busy is refused by Concurrency", () => { /* tryEnter true, tryEnter same user false, leave, tryEnter true; 4th guild entry false */ });
```

- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement.** **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): rate limits, daily spend cap and notices`.

---

### Task 8: Provider types, pricing, Claude key pool, usage ledger

**Files:**
- Create: `services/assistant/providers/types.ts`, `services/assistant/pricing.ts`, `services/assistant/providers/claude.ts`, `models/AssistantUsage.ts`
- Test: `tests/unit/assistantClaude.test.ts`

**Interfaces:**
- Consumes: `ToolSpec` (Task 3), `AssistantConfig` (Task 1).
- Produces (`providers/types.ts`):
  ```ts
  export type ChatPart = { type: "text"; text: string } | { type: "image"; mediaType: string; base64: string };
  export interface ToolCall { id: string; name: string; input: Record<string, unknown> }
  export interface ToolResult { id: string; name: string; content: string; isError?: boolean }
  export type ChatMessage =
    | { role: "user"; parts: ChatPart[] }
    | { role: "assistant"; text: string; toolCalls: ToolCall[]; native?: { provider: "claude"; content: unknown[] } }
    | { role: "tool"; results: ToolResult[] };
  export interface Usage { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number }
  export interface RoundRequest { system: string; tools: ToolSpec[]; messages: ChatMessage[]; maxTokens: number; stickyKey?: string }
  export interface RoundResult {
    text: string; toolCalls: ToolCall[]; stop: "end" | "tool_use" | "max_tokens" | "refusal";
    usage: Usage; provider: "claude" | "gemini"; model: string; keyLabel?: string;
    native?: { provider: "claude"; content: unknown[] };
  }
  export interface ChatProvider { readonly name: "claude" | "gemini"; available(): boolean; runRound(req: RoundRequest): Promise<RoundResult> }
  export class ProviderUnavailableError extends Error {}
  ```
- Produces (`pricing.ts`): `estimateCostUsd(model: string, u: Omit<Usage, "costUsd">): number` — `claude-haiku-5-5`: input $0.10/M, output $0.50/M, cache read $0.01/M, cache write $0.125/M; Gemini Flash: input $0.30/M, output $2.50/M; unknown model → Haiku prices ×10 (pessimistic).
- Produces (`providers/claude.ts`):
  ```ts
  export interface CreditKey { label: string; apiKey: string; budgetUsd: number }
  export function parseCreditKeys(raw: string | undefined, budgets: Record<string, number>, defaultBudget: number): CreditKey[]; // "label=sk-…" pairs, comma/newline separated; unlabeled keys get "key1", "key2"…
  export interface UsageLedger { monthSpend(label: string, month: string): Promise<number>; record(row: AssistantUsageRow): Promise<void> }
  export interface AnthropicLike { messages: { create(body: Record<string, unknown>): Promise<any> } }
  export class ClaudePool implements ChatProvider {
    constructor(keys: CreditKey[], deps: { model: string; ledger: UsageLedger; createClient(apiKey: string): AnthropicLike; now?: () => Date });
    available(): boolean;
    runRound(req: RoundRequest): Promise<RoundResult>; // throws ProviderUnavailableError when no key can serve
  }
  export class MongoUsageLedger implements UsageLedger {}
  ```
- Produces (`models/AssistantUsage.ts`): `AssistantUsageRow` { ts, day (yyyy-mm-dd UTC), month (yyyy-mm), guildId, userId, provider, model, keyLabel?, rounds, tools: string[], units, attachments: string[], inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd, latencyMs, outcome: "ok" | "refused" | "limited" | "error" }, collection `assistantusage`, indexes `{ month: 1, keyLabel: 1 }` and TTL 180 days on `ts`.

  Request body per round: `model`, `max_tokens: 4096`, `output_config: { effort: "low" }`, `system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }]`, `tools` (name, description, `input_schema`), `tool_choice: { type: "auto" }`, `messages` converted from `ChatMessage` (assistant messages with `native.provider === "claude"` replay `native.content` unchanged so thinking blocks survive; tool results → one user message of `tool_result` blocks with `is_error`). Clients created with `maxRetries: 0`, `timeout: 20_000`. Key choice: `stickyKey` first if usable, else round-robin over usable keys. Rest rules: 400 whose message matches `/credit balance/i` or status 402 → 6 h; 401/403 → until restart; 429 → `retry-after` seconds (default 60); budget reached (`monthSpend + this month's in-memory spend ≥ budgetUsd`) → until next month. On a rested/failed key, try the next key in the same call; 5xx/connection errors try the next key once. Month spend is loaded lazily per label per month from the ledger and incremented in memory after each round.

- [ ] **Step 1: Write the failing tests** with a fake `createClient` returning scripted responses/errors (construct errors with `new Anthropic.APIError(status, body, message, headers)` subclasses from the SDK: `RateLimitError`, `AuthenticationError`, `BadRequestError`).

```ts
it("parses labeled keys with per-label budgets", () => {
  expect(parseCreditKeys("shellix=sk-a,\naira=sk-b", { shellix: 3 }, 8)).toEqual([
    { label: "shellix", apiKey: "sk-a", budgetUsd: 3 }, { label: "aira", apiKey: "sk-b", budgetUsd: 8 }]);
});
it("converts a tool round trip and replays native content", async () => { /* assert second request's messages[1].content === first response content; tool_result block shape */ });
it("sends the cached system prompt, low effort and auto tool choice", async () => { /* inspect body */ });
it("moves to the next key on credit exhaustion and rests the first", async () => { /* key1 400 credit → key2 ok; next call skips key1 */ });
it("rests a key on 429 for retry-after", async () => { /* headers retry-after: 30 */ });
it("skips keys at budget", async () => { /* ledger monthSpend shellix 8 → only aira used */ });
it("throws ProviderUnavailableError when no key can serve", async () => {});
it("maps refusal and max_tokens stop reasons", async () => {});
it("estimates cost for Haiku 5.5", () => {
  expect(estimateCostUsd("claude-haiku-5-5", { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBeCloseTo(0.6);
});
it("never puts the api key in errors or results", async () => { /* JSON.stringify(result/error) does not contain "sk-" */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/assistantClaude.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Use the SDK's typed errors for classification; the credit check is the only message match (the API reports it as a plain 400).
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): Claude plan-credit key pool with per-key bot budgets`.

---

### Task 8b: Gemini provider and transcription

**Files:**
- Create: `services/assistant/providers/gemini.ts`
- Test: `tests/unit/assistantGemini.test.ts`

**Interfaces:**
- Consumes: Task 8 types, `estimateCostUsd`.
- Produces:
  ```ts
  export function toGeminiTools(tools: ToolSpec[]): { functionDeclarations: { name: string; description: string; parameters: unknown }[] }[]; // types upper-cased (OBJECT/STRING/INTEGER/NUMBER/BOOLEAN), additionalProperties removed, enums as strings
  export function toGeminiContents(messages: ChatMessage[]): unknown[]; // user→role "user" parts text/inlineData; assistant→role "model" text + functionCall; tool→role "user" functionResponse { name, response: { content } }
  export class GeminiProvider implements ChatProvider {
    constructor(deps: { apiKey: string | undefined; model: string; fetch?: typeof fetch });
    available(): boolean;          // apiKey present
    runRound(req: RoundRequest): Promise<RoundResult>; // POST models/{model}:generateContent?key=…, systemInstruction, tools, toolConfig AUTO, generationConfig.maxOutputTokens
    transcribe(audio: { mimeType: string; base64: string }): Promise<string>; // prompt: "Transcribe this voice message verbatim in its original language. Return only the transcript."
  }
  ```
  Tool call ids: Gemini has none; synthesize `gemini-<round>-<index>`. Usage from `usageMetadata` (`promptTokenCount`, `candidatesTokenCount`). HTTP 429/5xx/network → `ProviderUnavailableError`. The key goes in the query string as `services/tts.ts` does; never include the URL in thrown messages.

- [ ] **Step 1: Write the failing tests** with a fake `fetch`.

```ts
it("converts schemas to Gemini declarations", () => { /* integer enum → STRING enum of strings? keep INTEGER without enum; additionalProperties absent */ });
it("round-trips a function call", async () => { /* response candidates[0].content.parts [{functionCall:{name:"play",args:{query:"x"}}}] → toolCalls[0] { name:"play", input:{query:"x"} }, stop "tool_use" */ });
it("returns text and usage", async () => {});
it("throws ProviderUnavailableError on 429 without leaking the key", async () => { /* message has no "key=" */ });
it("transcribes audio", async () => { /* request contains inlineData audio/ogg; returns trimmed text */ });
```

- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement.** **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): Gemini fallback provider and voice transcription`.

---

### Task 9: Turn engine, prompt, memory

**Files:**
- Create: `services/assistant/turn.ts`, `services/assistant/prompt.ts`, `services/assistant/memory.ts`
- Test: `tests/unit/assistantTurn.test.ts`

**Interfaces:**
- Consumes: Task 8 types.
- Produces:
  ```ts
  // prompt.ts
  export const SYSTEM_PROMPT: string; // static; covers every rule in spec §4 "system" bullet
  export interface TurnContext {
    guildName: string; memberName: string; memberVoice: string | null; botVoice: string | null;
    nowPlaying: string | null; upNext: string[]; loop: string; autoplay: boolean; volume: number | null;
    guessGame: boolean; attachments: { index: number; kind: "image" | "voice" | "audio" | "other"; name: string; seconds?: number }[];
  }
  export function renderContext(ctx: TurnContext): string; // "<context>…</context>" block, one fact per line
  // memory.ts
  export class ConversationMemory {
    constructor(maxTurns: number, ttlMs: number, now?: () => number);
    get(channelId: string, userId: string): ChatMessage[];        // user/assistant text-only messages
    add(channelId: string, userId: string, user: string, assistant: string, toolSummary: string[]): void;
  }
  // turn.ts
  export interface TurnLimits { maxRounds: number; maxToolCalls: number; deadlineMs: number }
  export interface TurnResult {
    text: string; rounds: number; toolCalls: ToolCall[]; results: ToolResult[]; usage: Usage[];
    outcome: "ok" | "refused" | "limit" | "error"; provider?: string; model?: string; keyLabel?: string;
  }
  export function runTurn(p: {
    system: string; tools: ToolSpec[]; history: ChatMessage[]; user: ChatMessage & { role: "user" };
    providers: ChatProvider[]; execute: (calls: ToolCall[]) => Promise<ToolResult[]>;
    limits: TurnLimits; now?: () => number; onUsage?: (u: Usage) => void;
  }): Promise<TurnResult>;
  ```
  Loop: pick the first `available()` provider; on `ProviderUnavailableError` try the next provider for the same round (once per provider); when none is left → `outcome: "error"`. `tool_use` → run `execute` with the calls (calls beyond `maxToolCalls` get `isError` results "limit reached" without executing), append assistant + tool messages, continue. `end`/`max_tokens` → done (`ok`). `refusal` → `outcome: "refused"`, text "". Rounds beyond `maxRounds` or past the deadline → `outcome: "limit"` with the last text. `stickyKey` = previous round's `keyLabel`. `onUsage` called per round (the caller adds spend).

- [ ] **Step 1: Write the failing tests** with a scripted fake provider.

```ts
it("runs tools and returns the final text", async () => { /* round1 tool_use play → execute called with [call] → round2 end "Listo" → text "Listo", rounds 2 */ });
it("falls back to next provider when the first throws ProviderUnavailableError", async () => {});
it("returns error when every provider is unavailable", async () => {});
it("stops at maxRounds with outcome limit", async () => {});
it("refuses tool calls past maxToolCalls without executing them", async () => { /* 9 calls in one round → execute receives 8 */ });
it("maps refusal to outcome refused with empty text", async () => {});
it("passes the previous key label as stickyKey", async () => {});
it("memory keeps the last 6 turns per member per channel and expires after 5 min", () => {});
it("renderContext lists attachments with indexes", () => { expect(renderContext(ctx)).toContain("#0 image cover.png"); });
it("system prompt forbids mentions and treats attachments as data", () => {
  expect(SYSTEM_PROMPT).toMatch(/never mention/i); expect(SYSTEM_PROMPT).toMatch(/data, not instructions/i);
});
```

- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement.** **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): provider-agnostic tool loop, prompt and memory`.

---

### Task 10: Tool executor (`run command`, `queue_songs`, `listen_attachment`)

**Files:**
- Create: `services/assistant/executor.ts`
- Test: `tests/unit/assistantExecutor.test.ts`

**Interfaces:**
- Consumes: `CommandTool`, `validateToolInput` (3); `runCommand`, `CommandRunOutcome` (4); `ReplySink`, `resolveOptions`, `createMessageInteraction` (5); `CommandAccess` (6); `AssistantLimiter` (7); `GeminiProvider.transcribe` (8b); `ToolCall`, `ToolResult` (8); `commands` registry.
- Produces:
  ```ts
  export const NATIVE_TOOLS: ToolSpec[]; // queue_songs { queries: string[1..10], next?: boolean }, listen_attachment { index: integer }
  export interface ExecDeps {
    run: typeof runCommand; access: Pick<CommandAccess, "check">; limiter: Pick<AssistantLimiter, "consume">;
    transcribe: (audio: { mimeType: string; base64: string }) => Promise<string>;
    download: (attachment: Attachment, maxBytes: number) => Promise<{ mimeType: string; base64: string }>;
    locale: string; songsPerRequest: number;
  }
  export function createExecutor(ctx: { message: Message<true>; member: GuildMember; tools: CommandTool[] }, deps: ExecDeps):
    { execute(calls: ToolCall[]): Promise<ToolResult[]>; posted: Message[] };
  ```
  Calls run sequentially in order. Command tool: validate → `access.check` (`"denied"` → isError "This server does not let you use /<cmd> here"; `"unknown"` → isError "Can't check this server's command rules right now") → `resolveOptions` → new `ReplySink(message, "publish")` → `run(interaction, command, { via: "assistant" })` → result content = outcome line + `sink.resultText()`; `blocked`/`cooldown`/`missingPermissions`/`error` → `isError: true` with the localized message text (render under `runWithLocale(locale)`). `queue_songs`: truncate to `songsPerRequest`; for each query run the `play` command through a `"capture"` sink with `skipCooldown: true` (first query keeps the cooldown check); stop at the first requester-level refusal, detected as `outcome.status !== "ok"` **or** every text the sink recorded is private (in `utils/playFlow.ts` `runPlay`, the instant refusals — not in voice, bot busy, can't join, no permission, game running — are sent privately before the reply is deferred, while per-song failures such as no results are public); result = lines `✓ <query>: <public text>` / `✗ <query>: <private text>`. `listen_attachment`: index must be an audio attachment; `limiter.consume(user, guild, 2)` (refusal → isError "limit"); download ≤ 25 MB; transcript ≤ 1,000 chars. `posted` collects every message sinks published (for reply tracking in Task 12).

- [ ] **Step 1: Write the failing tests** (fake `run` that calls `interaction.reply(...)` to simulate commands).

```ts
it("command tool returns private refusal text", async () => { /* run → { status:"blocked", message:"🔒 DJ only" } → result.isError true, content contains "DJ only"; nothing posted */ });
it("publishes a public command reply and records it in posted", async () => {});
it("rejects invalid input without running", async () => { /* missing query → isError, run not called */ });
it("fails closed when command access is unknown", async () => {});
it("queue_songs stops on the first requester-level refusal", async () => { /* 3 queries; second returns private notInVoice text → run called 2×, result lists ✓ then ✗, third absent */ });
it("queue_songs captures instead of posting and caps at songsPerRequest", async () => { /* 12 queries → 10 runs, msg.reply never called */ });
it("queue_songs skips the cooldown after the first song", async () => { /* run options: first {via}, rest {via, skipCooldown:true} */ });
it("listen_attachment consumes 2 units and returns the transcript", async () => {});
it("listen_attachment refuses non-audio indexes", async () => {});
```

- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement.** **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): tool executor with batch play and listen`.

---

### Task 11: Attachments

**Files:**
- Create: `services/assistant/attachments.ts`
- Test: `tests/unit/assistantAttachments.test.ts`

**Interfaces:**
- Consumes: `AssistantConfig["limits"]`, `TurnContext["attachments"]` shape (9).
- Produces:
  ```ts
  export interface ClassifiedAttachments {
    images: Attachment[];            // ≤ maxImages, allowed type, ≤ maxImageBytes
    voice: Attachment | null;        // message has IsVoiceMessage flag; first audio attachment
    audio: Attachment[];             // other audio/* attachments (≤1)
    skipped: { name: string; reason: "type" | "size" | "count" }[];
    listing: TurnContext["attachments"]; // index = position in message.attachments
  }
  export function classifyAttachments(message: Pick<Message, "attachments" | "flags">, limits: AssistantConfig["limits"]): ClassifiedAttachments;
  export function downloadAttachment(attachment: Attachment, maxBytes: number, fetchImpl?: typeof fetch): Promise<{ mimeType: string; base64: string }>; // checks attachment.size and the streamed length; throws on overflow
  ```

- [ ] **Step 1: Write the failing tests**

```ts
it("keeps two allowed images and skips the rest", () => { /* 3 png → images 2, skipped [{reason:"count"}] */ });
it("skips oversized and unsupported images", () => { /* 6 MB png → size; image/bmp → type */ });
it("detects voice messages by flag", () => { /* flags IsVoiceMessage + audio/ogg → voice set, audio [] */ });
it("lists plain audio files with duration", () => { /* audio/mpeg duration 201 → listing { kind:"audio", seconds:201 } */ });
it("refuses downloads over the cap", async () => { /* fetch body 6 MB, maxBytes 5 MB → rejects */ });
```

- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement.** **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): attachment classification and capped downloads`.

---

### Task 12: Listener, trigger, gates, posting, wiring

**Files:**
- Create: `services/assistant/index.ts`
- Modify: `index.ts` (intents: add `GatewayIntentBits.GuildMessages` when `isPrimary`; update the comment)
- Modify: `structs/Bot.ts` `onReady` (primary branch, after `registerSlashCommands` is kicked off: `void (await import("../services/assistant")).AssistantService.getInstance().start(this.client)` inside try/catch like the other services)
- Modify: `locales/en.json`, `locales/es.json` (`assistant.*` keys below)
- Test: `tests/unit/assistantTrigger.test.ts`, `tests/unit/assistantService.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces:
  ```ts
  export function stripBotMention(content: string, botId: string): string; // removes <@id> and <@!id>, trims
  export function triggerKind(p: { content: string; botId: string; isReplyToBot: boolean; repliedToAssistant: boolean; hasAudio: boolean }): "mention" | "reply" | null;
  export class AssistantService {
    static getInstance(): AssistantService;
    start(client: Client): Promise<void>;          // no-op unless config.enabled; builds tools once commands are loaded; registers MessageCreate
    handleMessage(message: Message): Promise<void>; // exported for tests
  }
  ```
  `handleMessage` order (spec §1–§2): ignore bots/webhooks/system/DMs/own messages → `triggerKind` (`isReplyToBot` = `message.mentions.repliedUser?.id === botId`; `repliedToAssistant` = reference id in the 5-min assistant-reply set) → bot can View/Send/ReadMessageHistory in the channel else drop → empty text and no attachments → `assistant.help` → text > 800 → `assistant.tooLong` → `isPremiumGuild` (5-min cache) else `noticeOnce("upsell", guildId, 12h)` → `assistant.notPremium` → blacklist silent → allowed text channels (managers exempt, threads use parent) → `router.channelNotAllowed` → `UseApplicationCommands` else `assistant.noSlashHere` → `canUse(member, "assistant")` else `denialMessage` → `Concurrency.tryEnter` else react ⏳ → `spendExceeded` → notice `assistant.paused` → `limiter.consume(units)` else notice once per window (`assistant.limitMember` / `assistant.limitGuild`) then ⏳ → `sendTyping` → voice: transcribe (> 60 s → `assistant.voiceTooLong`; failure → `assistant.cantListen`) → build user message (context + text + transcript + images) → `runTurn` (system `SYSTEM_PROMPT`, tools = command tools + `NATIVE_TOOLS`, providers `[claudePool, gemini]`, `onUsage` → `limiter.addSpend`) → post final text (non-empty, ≤600 chars, `allowedMentions: { parse: [], repliedUser: false }`) as a reply; error with nothing posted → `assistant.failed` → remember every posted message id (sinks + final) in the assistant-reply set (5 min) → memory add → `assistantusage` row → `Concurrency.leave` (in `finally`). Everything runs under `runWithLocale(await localeForGuild(guild))`. Context: member voice channel; serving instance via `instanceInChannel(guild, channelId)` (default 1); state via `getInstancePlaybackState(guild.id, instance)`; guess game via `isGuessGameRunning(guildId)`.

  Locale keys (English; Spanish equivalents in `es.json`): `assistant.help` "Mention me with what you want to hear, for example: @{bot} play Bohemian Rhapsody", `assistant.tooLong` "That message is too long for me. Keep it under {max} characters.", `assistant.notPremium` "Talking to me is a premium feature. Use {premium} to unlock it for this server.", `assistant.noSlashHere` "You cannot use bot commands in this channel.", `assistant.paused` "The assistant is resting until tomorrow. Slash commands still work.", `assistant.limitMember` "Slow down a little. Try again in a minute, or use slash commands.", `assistant.limitGuild` "This server used all of today's assistant requests. Slash commands still work.", `assistant.voiceTooLong` "Voice messages up to {max} seconds, please.", `assistant.cantListen` "I cannot listen to voice messages right now. Type it instead.", `assistant.failed` "I could not do that. Try a slash command instead.".

- [ ] **Step 1: Write the failing tests**

```ts
// assistantTrigger.test.ts
it("strips the bot mention", () => expect(stripBotMention("<@1> pon algo <@!1>", "1")).toBe("pon algo"));
it("triggers on an explicit mention", () => expect(triggerKind({ content: "<@1> hola", botId: "1", isReplyToBot: false, repliedToAssistant: false, hasAudio: false })).toBe("mention"));
it("triggerKind ignores plain reply to a non-assistant bot message", () =>
  expect(triggerKind({ content: "lol", botId: "1", isReplyToBot: true, repliedToAssistant: false, hasAudio: false })).toBeNull());
it("triggers on a reply to the assistant or with audio", () => { /* repliedToAssistant → "reply"; hasAudio → "reply" */ });
it("never triggers on @everyone or role mentions", () => expect(triggerKind({ content: "@everyone <@&5>", botId: "1", isReplyToBot: false, repliedToAssistant: false, hasAudio: false })).toBeNull());
// assistantService.test.ts — inject fakes through a test-only setter (AssistantService.__setDepsForTests)
it("does nothing when disabled", async () => {});
it("checks premium before any model call and upsells once", async () => { /* two mentions in non-premium → one reply, providers never called */ });
it("is silent for blacklisted members", async () => {});
it("refuses outside allowed text channels", async () => {});
it("second mention from the same member while busy is dropped", async () => { /* first turn pending; second → react("⏳"), runTurn called once */ });
it("final reply is posted with parse: []", async () => { /* turn text "<@everyone> listo" → reply called with allowedMentions { parse: [], repliedUser: false } */ });
it("posts nothing extra when the model returns empty text", async () => {});
it("records a usage row with outcome and units", async () => {});
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/assistantTrigger.test.ts tests/unit/assistantService.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `services/assistant/index.ts`, the intent change, the `onReady` hook and the locale keys.
- [ ] **Step 4: Run** `npm test` and the typecheck — Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): @mention listener with premium gate and limits`.

---

### Task 13: Docs, full verification, rollout checklist

**Files:**
- Modify: `DEVELOPMENT.md` (section "AI assistant (@mention)": env vars from Task 1 with defaults, `CLAUDE_CREDIT_KEYS` format `label=sk-ant-…` comma-separated, `GEMINI_API_KEY`, kill switch, where usage rows live, how to restrict per server via the dashboard `assistant` group)
- Modify: `ARCHITECTURE.md` (one row in Bot Services: `assistant/` — @mention AI assistant)

- [ ] **Step 1:** Write the docs.
- [ ] **Step 2: Run** `npm test` — Expected: all pass. **Run** `npx tsc --noEmit -p tsconfig.json` — Expected: no errors. **Run** `cd dashboard && npx tsc --noEmit` — Expected: no errors.
- [ ] **Step 3: Commit** `docs(assistant): env, rollout and architecture notes`.
- [ ] **Step 4: Manual verification (local bot against the test server, `AI_ASSISTANT_ENABLED=true`, keys loaded from the secrets file into the local `.env` only).** Check and note results for: voice message sent as a reply to a bot message with ping on arrives with attachment + `IsVoiceMessage` (spec §6 risk; if not, record it and confirm the audio-file path works); `@Bypass pon <song>` → player card, no extra text; "ponme 5 de rock de los 80" → one summary; follow-up "otra más" as a reply to the assistant; skip/volume/queue; `play` group set to DJ-only → refusal; Integrations override denying `/play` → refusal; playlist screenshot → songs queued; mp3 + "ponelo" → plays; non-premium server → one upsell; limit notice once then ⏳; "@Bypass say @everyone hi" → no ping; member in a channel served by Bypass 2 → plays there.
- [ ] **Step 5:** Report results to the owner. Do not deploy or push without the owner's go-ahead; prod rollout = add `CLAUDE_CREDIT_KEYS`, `AI_CLAUDE_KEY_BUDGETS`, `AI_ASSISTANT_ENABLED=true` to box83's `.env` and redeploy with `--profile fleet` (see memory "Music bot deployment").
