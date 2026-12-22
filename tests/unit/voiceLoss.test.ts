import { EventEmitter } from "events";
import { describe, expect, it } from "vitest";
import { guildEvent } from "../../services/telemetry/events";
import {
  DROP_WINDOW_MS,
  judgeVoiceLoss,
  KICKED_CLOSE_CODE,
  SETTLE_MS,
  takeVoiceDrop,
  voiceLossCause,
  watchVoiceConnection
} from "../../services/voiceLoss";

const now = 1_000_000;

describe("voiceLossCause", () => {
  it("blames a member when nothing else went wrong", () => {
    expect(voiceLossCause({ inGuild: true, channelExists: true, now })).toBe("member");
    // Discord's "disconnected from the channel" close code is a member's doing too.
    expect(voiceLossCause({ inGuild: true, channelExists: true, drop: { at: now - 1000, closeCode: KICKED_CLOSE_CODE }, now })).toBe("member");
  });

  it("says the connection failed when it broke shortly before", () => {
    expect(voiceLossCause({ inGuild: true, channelExists: true, drop: { at: now - 60_000, closeCode: 4006 }, now })).toBe("connectionLost");
    // An adapter or endpoint loss carries no close code.
    expect(voiceLossCause({ inGuild: true, channelExists: true, drop: { at: now - 1000 }, now })).toBe("connectionLost");
  });

  it("ignores a break the connection recovered from long ago", () => {
    expect(voiceLossCause({ inGuild: true, channelExists: true, drop: { at: now - DROP_WINDOW_MS - 1, closeCode: 4006 }, now })).toBe("member");
  });

  it("tells a deleted channel and a removal from the server apart", () => {
    expect(voiceLossCause({ inGuild: true, channelExists: false, now })).toBe("channelDeleted");
    expect(voiceLossCause({ inGuild: false, channelExists: false, drop: { at: now, closeCode: 4006 }, now })).toBe("removed");
  });
});

describe("watchVoiceConnection", () => {
  it("notes breaks, not the bot's own leaves, once per connection", () => {
    const conn = new EventEmitter();
    let t = now;
    watchVoiceConnection("g1", conn, () => t);
    watchVoiceConnection("g1", conn, () => t); // a second connect event must not double the listener
    expect(conn.listenerCount("stateChange")).toBe(1);

    conn.emit("stateChange", {}, { status: "disconnected", reason: 3 }); // Manual: our own leave
    expect(takeVoiceDrop("g1")).toBeUndefined();

    t = now + 5;
    conn.emit("stateChange", {}, { status: "disconnected", reason: 0, closeCode: 4006 });
    conn.emit("stateChange", {}, { status: "connecting" });
    expect(takeVoiceDrop("g1")).toEqual({ at: now + 5, closeCode: 4006 });
    expect(takeVoiceDrop("g1")).toBeUndefined(); // forgotten once read
  });

  it("does nothing without a connection", () => {
    expect(() => watchVoiceConnection("g2", null)).not.toThrow();
  });
});

describe("judgeVoiceLoss", () => {
  it("waits for the server to settle, then reports the cause with the noted break", () => {
    const conn = new EventEmitter();
    watchVoiceConnection("g3", conn, () => now);
    conn.emit("stateChange", {}, { status: "disconnected", reason: 1 });

    let scheduled: { fn: () => void; ms: number } | undefined;
    const causes: string[] = [];
    judgeVoiceLoss("g3", { inGuild: () => true, channelExists: () => true }, (c) => causes.push(c), {
      schedule: (fn, ms) => (scheduled = { fn, ms }),
      now: () => now + 70_000
    });
    expect(causes).toEqual([]);
    expect(scheduled?.ms).toBe(SETTLE_MS);
    scheduled!.fn();
    expect(causes).toEqual(["connectionLost"]);
  });

  it("keeps going when probing the server throws", () => {
    let run: (() => void) | undefined;
    judgeVoiceLoss(
      "g4",
      {
        inGuild: () => {
          throw new Error("gone");
        },
        channelExists: () => true
      },
      () => {
        throw new Error("must not report");
      },
      { schedule: (fn) => (run = fn) }
    );
    expect(() => run!()).not.toThrow();
  });
});

describe("voice_slow event", () => {
  it("carries where the connection was stuck, the rejoins and the time to ready", () => {
    expect(
      guildEvent({ guildId: "g", event: "voice_slow", name: "N", memberCount: 4, slow: { stuck: "connecting:2", resends: 2, rejoins: 1, readyMs: 16_400.4 } })
    ).toMatchObject({ kind: "guild", event: "voice_slow", stuck: "connecting:2", rejoins: 1, readyMs: 16_400 });
  });

  it("leaves readyMs out when the connection never got ready", () => {
    const ev = guildEvent({ guildId: "g", event: "voice_slow", name: "N", memberCount: 4, slow: { stuck: "signalling", resends: 0, rejoins: 2, readyMs: null } });
    expect(ev).toMatchObject({ stuck: "signalling", rejoins: 2 });
    expect(ev).not.toHaveProperty("readyMs");
  });
});

describe("voice_lost event", () => {
  it("carries the cause as its reason", () => {
    expect(guildEvent({ guildId: "g", event: "voice_lost", name: "N", memberCount: 83, reason: "member" })).toMatchObject({
      kind: "guild",
      event: "voice_lost",
      reason: "member",
      memberCount: 83
    });
    expect(guildEvent({ guildId: "g", event: "join", name: "N", memberCount: 5 })).not.toHaveProperty("reason");
  });
});
