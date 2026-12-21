/**
 * Translate the English catalog (messages/en/<namespace>.json, one file per
 * top-level namespace) into every site locale, filling only keys that are
 * missing or whose English text changed since the last run.
 *
 *   node scripts/translate-messages.mjs              # all locales, Batch API
 *   node scripts/translate-messages.mjs es ja        # some locales
 *   node scripts/translate-messages.mjs --dry        # count what would be translated
 *   node scripts/translate-messages.mjs --sync       # plain requests instead of a batch
 *
 * Cost: the newest Claude Haiku (5.5: $0.10 / $0.50 per MTok) through the Message Batches
 * API (−50 %), thinking off, structured JSON output. A translation that breaks
 * the ICU message (lost {argument}, renamed <tag>, unparsable plural) is
 * retried once on the newest Claude Sonnet; if that also fails the key stays on the
 * English fallback (src/i18n/request.ts) and is retried on the next run.
 *
 * API keys: C:\Users\airau\.secrets\claude-credit-keys.env (plan-credit keys,
 * rotated on "credit balance too low") or ANTHROPIC_API_KEY. Never printed.
 */
import Anthropic from "@anthropic-ai/sdk";
import { parse, TYPE } from "@formatjs/icu-messageformat-parser";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withClaudeModel } from "../../shared/ai/claudeModels.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(here, "..", "messages");
const SNAPSHOT = path.join(DIR, ".en-snapshot.json");
const KEYS_FILE = "C:\\Users\\airau\\.secrets\\claude-credit-keys.env";
const MODEL = "haiku";
const RETRY_MODEL = "sonnet";
const CHUNK = 60;

const LANGUAGES = {
  es: "Spanish (neutral, understood in Latin America and Spain; informal tú)",
  "pt-BR": "Brazilian Portuguese (informal você)",
  fr: "French (informal tu, as Discord uses)",
  de: "German (informal du, as Discord uses)",
  ru: "Russian (informal ты, as Discord uses)",
  "zh-CN": "Simplified Chinese (mainland China)",
  ja: "Japanese (polite です/ます style, natural app UI wording)",
  ar: "Modern Standard Arabic",
  id: "Indonesian (friendly, natural app UI wording)",
};

const SYSTEM = `You translate the website and web dashboard of "Bypass", a Discord music bot.
The dashboard has a music-festival theme: each bot instance is a "stage", the overview is a festival "bill", saved playlists are "setlists".

Rules:
- Natural, concise UI copy, the way popular consumer apps (Discord, Spotify) read in the target language. Match the register given for the language.
- Messages use ICU MessageFormat. Keep every {argument} name exactly as is; never translate text inside braces that is an argument name. In {count, plural, ...} / {x, select, ...} keep the keywords (plural, select, one, other, =0, …) and translate only the text inside each branch; use the plural categories the target language needs (e.g. Russian one/few/many/other, Arabic zero/one/two/few/many/other, Japanese/Chinese/Indonesian only other). Keep # inside plural branches.
- Keep rich-text tags such as <link>…</link>, <b>…</b>, <code>…</code> with the same names, wrapping the equivalent words.
- Never translate: Bypass, Discord, Spotify, YouTube, SoundCloud, Apple Music, Deezer, Patreon, top.gg, GitHub, Founder (plan name), slash commands (/play, /premium link, /247 …), URLs, units (kbps, MB), emoji, keyboard keys.
- Keep leading/trailing punctuation style, line breaks (\\n) and typographic quotes appropriate for the language. Do not add explanations.
- The key path is context (e.g. "player.skip" is a button in the dashboard player, "legal.privacy.*" is the privacy policy, "commandsData.docs.*" documents a bot command). Return one translation per input key, with the same key.`;

const SCHEMA = {
  type: "object",
  properties: {
    translations: {
      type: "array",
      items: {
        type: "object",
        properties: { key: { type: "string" }, text: { type: "string" } },
        required: ["key", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["translations"],
  additionalProperties: false,
};

// ---------------------------------------------------------------- helpers

function flatten(obj, prefix = "", out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object") flatten(v, key, out);
    else if (typeof v === "string") out[key] = v;
  }
  return out;
}

/** Rebuild a nested object in the English key order (stable diffs). */
function unflattenLike(enFlat, flat) {
  const out = {};
  for (const key of Object.keys(enFlat)) {
    if (typeof flat[key] !== "string") continue;
    const parts = key.split(".");
    let node = out;
    for (const part of parts.slice(0, -1)) node = node[part] ??= {};
    node[parts.at(-1)] = flat[key];
  }
  return out;
}

const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback);

/**
 * Arguments and tags of an ICU message, or null if it doesn't parse.
 * `plain` = arguments printed as values ({name}, {n, number}); `selectors` =
 * arguments only used to pick a plural/select branch.
 */
function signature(message) {
  let ast;
  try {
    ast = parse(message, { requiresOtherClause: true });
  } catch {
    return null;
  }
  const plain = new Set();
  const selectors = new Set();
  const tags = new Set();
  const walk = (nodes) => {
    for (const node of nodes) {
      if (node.type === TYPE.tag) {
        tags.add(node.value);
        walk(node.children);
      } else if (node.type === TYPE.plural || node.type === TYPE.select) {
        selectors.add(node.value);
        for (const option of Object.values(node.options)) walk(option.value);
      } else if (node.type !== TYPE.literal && node.type !== TYPE.pound && "value" in node) {
        plain.add(node.value);
      }
    }
  };
  walk(ast);
  return { plain, selectors, tags };
}

const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

/**
 * A translation is usable when it parses, keeps every tag and every printed
 * argument, and invents none. A plural/select may disappear: languages
 * without grammatical number (Chinese, Japanese, Indonesian) need no branch
 * for "is/are", and an unused argument is harmless at runtime.
 */
function valid(english, translated) {
  if (typeof translated !== "string" || !translated.trim()) return false;
  const want = signature(english);
  const got = signature(translated);
  if (!want || !got) return false;
  if (!sameSet(want.tags, got.tags)) return false;
  const allowed = new Set([...want.plain, ...want.selectors]);
  const used = new Set([...got.plain, ...got.selectors]);
  if ([...used].some((arg) => !allowed.has(arg))) return false;
  return [...want.plain].every((arg) => used.has(arg));
}

// ---------------------------------------------------------------- API keys

function loadKeys() {
  const keys = [];
  if (fs.existsSync(KEYS_FILE)) {
    for (const line of fs.readFileSync(KEYS_FILE, "utf8").split(/\r?\n/)) {
      const m = line.match(/^CLAUDE_(SHELLIX|AIRA|EDU)=(.+)$/);
      if (m && m[2].trim()) keys.push({ label: m[1].toLowerCase(), key: m[2].trim() });
    }
  }
  if (!keys.length && process.env.ANTHROPIC_API_KEY) keys.push({ label: "env", key: process.env.ANTHROPIC_API_KEY });
  return keys;
}

const keys = loadKeys();
const dead = new Set();

function isCreditProblem(error) {
  const message = String(error?.error?.error?.message ?? error?.message ?? "");
  return (
    error?.status === 402 ||
    (error instanceof Anthropic.BadRequestError && /credit balance/i.test(message)) ||
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  );
}

/** Run `fn(client)` with the first key that has credits; rotate on credit/auth errors. */
async function withClient(fn) {
  for (const entry of keys) {
    if (dead.has(entry.label)) continue;
    const client = new Anthropic({ apiKey: entry.key, maxRetries: 4, timeout: 10 * 60 * 1000 });
    try {
      return await fn(client, entry.label);
    } catch (error) {
      if (isCreditProblem(error)) {
        console.warn(`  key "${entry.label}" unusable (${error.status}); rotating`);
        dead.add(entry.label);
        continue;
      }
      throw error;
    }
  }
  throw new Error("No API key with credits left");
}

// ---------------------------------------------------------------- requests

function requestParams(locale, entries, model) {
  return {
    model,
    max_tokens: 16000,
    // Haiku takes thinking off; Sonnet always thinks, so it gets the lowest effort.
    ...(model.startsWith("claude-haiku") ? { thinking: { type: "disabled" } } : {}),
    output_config: {
      ...(model.startsWith("claude-haiku") ? {} : { effort: "low" }),
      format: { type: "json_schema", schema: SCHEMA },
    },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: `Target language: ${LANGUAGES[locale]} (locale "${locale}").\n\nMessages (JSON, key → English):\n${JSON.stringify(
          Object.fromEntries(entries),
          null,
          1,
        )}`,
      },
    ],
  };
}

function readTranslations(message) {
  if (message.stop_reason === "refusal" || message.stop_reason === "schema_enforcement_failed") return {};
  const text = message.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  try {
    return Object.fromEntries(JSON.parse(text).translations.map((t) => [t.key, t.text]));
  } catch {
    return {};
  }
}

async function runBatch(jobs) {
  return withClient(async (client) => {
    const batch = await withClaudeModel(client, MODEL, (model) =>
      client.messages.batches.create({
        requests: jobs.map((job) => ({ custom_id: job.id, params: requestParams(job.locale, job.entries, model) })),
      }),
    );
    console.log(`batch ${batch.id}: ${jobs.length} requests`);
    let status = batch;
    while (status.processing_status !== "ended") {
      await new Promise((r) => setTimeout(r, 20_000));
      status = await client.messages.batches.retrieve(batch.id);
      const c = status.request_counts;
      console.log(`  ${status.processing_status}: ${c.succeeded} ok, ${c.processing} processing, ${c.errored} errored`);
    }
    const results = new Map();
    for await (const result of await client.messages.batches.results(batch.id)) {
      if (result.result.type === "succeeded") results.set(result.custom_id, readTranslations(result.result.message));
    }
    return results;
  });
}

async function runSync(job, tier) {
  return withClient(async (client) =>
    readTranslations(await withClaudeModel(client, tier, (model) => client.messages.create(requestParams(job.locale, job.entries, model)))),
  );
}

/** Run promises at most `limit` at a time. */
async function pool(items, limit, fn) {
  const out = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

// ---------------------------------------------------------------- main

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry");
  const sync = args.includes("--sync");
  const only = args.filter((a) => !a.startsWith("--"));
  const locales = Object.keys(LANGUAGES).filter((l) => !only.length || only.includes(l));

  const enDir = path.join(DIR, "en");
  const en = Object.fromEntries(
    fs.readdirSync(enDir).filter((f) => f.endsWith(".json")).sort().map((f) => [f.slice(0, -5), readJson(path.join(enDir, f), {})]),
  );
  const enFlat = flatten(en);
  const snapshot = readJson(SNAPSHOT, {});
  const catalogs = Object.fromEntries(locales.map((l) => [l, flatten(readJson(path.join(DIR, `${l}.json`), {}))]));

  const jobs = [];
  for (const locale of locales) {
    const todo = Object.entries(enFlat).filter(
      ([key, english]) => typeof catalogs[locale][key] !== "string" || snapshot[locale]?.[key] !== english,
    );
    console.log(`${locale}: ${todo.length} to translate`);
    for (let i = 0; i < todo.length; i += CHUNK) {
      jobs.push({ id: `${locale}__${i / CHUNK}`, locale, entries: todo.slice(i, i + CHUNK) });
    }
  }
  if (dry || !jobs.length) return;
  if (!keys.length) throw new Error("No API keys found");

  const results = sync
    ? new Map((await pool(jobs, 6, async (job) => [job.id, await runSync(job, MODEL).catch(() => ({}))])))
    : await runBatch(jobs);

  /** Snapshot (per locale) = the English text each stored translation was made from. */
  const accept = (locale, key, english, text) => {
    catalogs[locale][key] = text;
    (snapshot[locale] ??= {})[key] = english;
  };

  // Validate; collect failures for one retry on the stronger model.
  const retry = [];
  for (const job of jobs) {
    const got = results.get(job.id) ?? {};
    const failed = [];
    for (const [key, english] of job.entries) {
      if (valid(english, got[key])) accept(job.locale, key, english, got[key]);
      else failed.push([key, english]);
    }
    if (failed.length) retry.push({ id: `${job.id}__retry`, locale: job.locale, entries: failed });
  }
  if (retry.length) {
    const count = retry.reduce((n, j) => n + j.entries.length, 0);
    console.log(`retrying ${count} invalid/missing translations on ${RETRY_MODEL}`);
    await pool(retry, 4, async (job) => {
      const got = await runSync(job, RETRY_MODEL).catch(() => ({}));
      for (const [key, english] of job.entries) {
        if (valid(english, got[key])) accept(job.locale, key, english, got[key]);
        else console.warn(`  ✗ ${job.locale} ${key} (English fallback): ${JSON.stringify(got[key] ?? null)}`);
      }
    });
  }

  for (const locale of locales) {
    fs.writeFileSync(path.join(DIR, `${locale}.json`), JSON.stringify(unflattenLike(enFlat, catalogs[locale]), null, 2) + "\n");
  }
  fs.writeFileSync(SNAPSHOT, JSON.stringify(snapshot, null, 2) + "\n");
  console.log("done");
}

main().catch((error) => {
  console.error(error?.message ?? error);
  process.exit(1);
});
