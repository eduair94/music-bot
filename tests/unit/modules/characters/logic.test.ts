import { afterEach, describe, expect, it } from "vitest";
import {
  appendTurns,
  characterLimits,
  cleanReply,
  customKey,
  DEFAULT_EMOJI,
  defaultColor,
  emojiAvatarUrl,
  isSingleEmoji,
  MEMORY_TURNS,
  parseColor,
  TURN_MAX,
  validateCharacter
} from "../../../../modules/characters/services/logic";

const valid = {
  name: "Ziggy Starlight",
  emoji: "🚀",
  color: "#a855f7",
  description: "Glam-rock space traveller",
  persona: "Speaks like a dramatic glam-rock star from Mars and recommends synth albums."
};

describe("custom character input", () => {
  it("cleans and keys a valid character", () => {
    const result = validateCharacter({ ...valid, name: "  Ziggy   Starlight ", persona: `${valid.persona}\n\n\n\nMore.` });
    expect(result).toEqual({
      ok: true,
      value: {
        key: "x-ziggy-starlight",
        name: "Ziggy Starlight",
        emoji: "🚀",
        color: 0xa855f7,
        description: valid.description,
        persona: `${valid.persona}\n\nMore.`
      }
    });
  });

  it("gives a default emoji and a stable colour when they are left empty", () => {
    const result = validateCharacter({ ...valid, emoji: "", color: "" });
    expect(result.ok && result.value.emoji).toBe(DEFAULT_EMOJI);
    expect(result.ok && result.value.color).toBe(defaultColor("x-ziggy-starlight"));
  });

  it("names every field that does not pass", () => {
    const result = validateCharacter({ name: "x", emoji: "<:pepe:123>", color: "purple", description: "ok", persona: "too short" });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.problems).toEqual([
      { field: "name", reason: "length" },
      { field: "emoji", reason: "invalid" },
      { field: "color", reason: "invalid" },
      { field: "description", reason: "length" },
      { field: "persona", reason: "length" }
    ]);
  });

  it("refuses names Discord or members would misread", () => {
    for (const name of ["Discord Mod", "clyde", "Bypass Bot", "@everyone", "Server Admin"]) {
      const result = validateCharacter({ ...valid, name });
      expect(result.ok, name).toBe(false);
    }
    // Words that only contain a reserved word stay allowed.
    expect(validateCharacter({ ...valid, name: "Sphere Sounds" }).ok).toBe(true);
  });

  it("keys names in any script", () => {
    expect(customKey("Beyoncé Fan Club")).toBe("x-beyonce-fan-club");
    expect(customKey("音楽の先生")).toMatch(/^x-[0-9a-z]+$/);
    expect(customKey("音楽の先生")).toBe(customKey("音楽の先生"));
    expect(customKey("a".repeat(40)).length).toBeLessThanOrEqual(30);
  });

  it("accepts one emoji only", () => {
    for (const emoji of ["🎸", "✍️", "🧑‍🎤", "🇺🇾", "👍🏽", "#️⃣"]) expect(isSingleEmoji(emoji), emoji).toBe(true);
    for (const text of ["🎸🎹", "a", "<:pepe:123>", ""]) expect(isSingleEmoji(text), text).toBe(false);
  });

  it("reads hex colours", () => {
    expect(parseColor("#1db954")).toBe(0x1db954);
    expect(parseColor("FFF")).toBe(0xffffff);
    expect(parseColor("green")).toBeNull();
  });
});

describe("avatars", () => {
  it("points at the Twemoji file of the emoji", () => {
    expect(emojiAvatarUrl("🎸")).toMatch(/\/1f3b8\.png$/);
    // FE0F is dropped unless the sequence has a zero-width joiner.
    expect(emojiAvatarUrl("✍️")).toMatch(/\/270d\.png$/);
    expect(emojiAvatarUrl("🧑‍🎤")).toMatch(/\/1f9d1-200d-1f3a4\.png$/);
  });
});

describe("memory", () => {
  it("keeps the last MEMORY_TURNS messages, each cut short", () => {
    let turns = appendTurns([], "hi", "hello");
    for (let i = 0; i < 20; i++) turns = appendTurns(turns, `q${i}`, `a${i}`);
    expect(turns).toHaveLength(MEMORY_TURNS);
    expect(turns.at(-1)).toEqual({ role: "character", text: "a19" });
    expect(turns.at(-2)).toEqual({ role: "user", text: "q19" });
    expect(appendTurns([], "x".repeat(5000), "y")[0].text.length).toBe(TURN_MAX);
  });
});

describe("replies", () => {
  it("never pings anyone", () => {
    const text = cleanReply("Hey @everyone and @here, ask <@123> or <@&456>!");
    expect(text).not.toMatch(/@everyone|@here|<@/);
  });
});

describe("limits", () => {
  afterEach(() => {
    delete process.env.CHARACTERS_FREE_DAILY;
  });

  it("gives premium more than free, and the owner no daily cap", () => {
    const free = characterLimits({ premium: false, unlimited: false });
    const premium = characterLimits({ premium: true, unlimited: false });
    const owner = characterLimits({ premium: true, unlimited: true });
    expect(premium.chatServer).toBeGreaterThan(free.chatServer);
    expect(premium.imageMember).toBeGreaterThan(free.imageMember);
    expect(premium.customCharacters).toBeGreaterThan(free.customCharacters);
    expect(owner.chatServer).toBe(Infinity);
    expect(owner.imageFleet).toBe(Infinity);
  });

  it("reads overrides from the environment", () => {
    process.env.CHARACTERS_FREE_DAILY = "7";
    expect(characterLimits({ premium: false, unlimited: false }).chatServer).toBe(7);
  });
});
