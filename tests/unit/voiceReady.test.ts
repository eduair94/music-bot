import { describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import {
  CHECK_MS,
  discoveryPacket,
  GIVE_UP_MS,
  guardVoiceReady,
  isLeavingToRejoin,
  keepQueueOnFreshJoin,
  LEAVE_MS,
  MAX_REJOINS,
  STEP_STUCK_MS,
  UDP_STUCK_MS,
  type SlowVoice
} from "../../services/voiceReady";

let guilds = 0;

/**
 * A voice connection as discord-voip shapes it, on a Discord that answers a
 * join only when the bot is not in the channel already.
 */
class FakeConnection extends EventEmitter {
  guildId = `guild-${++guilds}`;
  joinConfig = { guildId: this.guildId, selfDeaf: true, selfMute: false };
  sent: Buffer[] = [];
  payloads: { op: number; d: { channel_id: string | null } }[] = [];
  gatewayUp = true;
  rejoins = 0;
  adapter = {
    sendPayload: (payload: unknown) => {
      this.payloads.push(payload as FakeConnection["payloads"][number]);
      return this.gatewayUp;
    }
  };
  state: { status: string; adapter: FakeConnection["adapter"]; networking?: unknown } = { status: "signalling", adapter: this.adapter };

  rejoin(): boolean {
    this.rejoins++;
    this.set("signalling", this.state.networking);
    return this.gatewayUp;
  }
  set(status: string, networking?: unknown): void {
    const old = this.state;
    this.state = { status, adapter: this.adapter, networking };
    this.emit("stateChange", old, this.state);
  }
  /** Networking at `code`; at the UDP handshake it has a socket and our ssrc. Its errors are the connection's. */
  connecting(code: number): EventEmitter {
    const udp = { send: (packet: Buffer) => void this.sent.push(packet) };
    const networking = Object.assign(new EventEmitter(), {
      state: code === 2 ? { code, udp, connectionData: { ssrc: 77 } } : { code }
    });
    networking.on("error", (error) => this.emit("error", error));
    networking.on("stateChange", (_old, state: { code: number }) => state.code === 4 && this.set("ready", networking));
    networking.on("close", () => this.rejoin());
    this.set("connecting", networking);
    return networking;
  }
}

function harness() {
  let t = 0;
  const timers: { at: number; fn: () => void; cancelled: boolean }[] = [];
  const reports: SlowVoice[] = [];
  const deps = {
    now: () => t,
    schedule: (fn: () => void, ms: number) => {
      const timer = { at: t + ms, fn, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    }
  };
  const advance = (ms: number) => {
    const end = t + ms;
    for (;;) {
      const due = timers.filter((x) => !x.cancelled && x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.cancelled = true;
      t = due.at;
      due.fn();
    }
    t = end;
  };
  return { deps, advance, reports, report: (s: SlowVoice) => reports.push(s), pending: () => timers.filter((x) => !x.cancelled).length };
}

/** The first check at which a step that began at 0 has lasted `ms`. */
const checkAfter = (ms: number) => Math.ceil(ms / CHECK_MS) * CHECK_MS;

describe("guardVoiceReady", () => {
  it("does nothing to a connection that gets ready in time, and reports nothing", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    h.advance(300);
    c.connecting(1);
    h.advance(300);
    c.connecting(2);
    h.advance(300);
    c.set("ready");
    h.advance(GIVE_UP_MS);
    expect([c.rejoins, c.sent.length, c.payloads.length]).toEqual([0, 0, 0]);
    expect(h.reports).toEqual([]);
    expect(h.pending()).toBe(0);
  });

  it("sends the UDP handshake's lost datagram again, and the connection goes on", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.connecting(2);
    h.advance(CHECK_MS);
    expect(c.sent).toEqual([discoveryPacket(77)]);
    h.advance(100);
    c.connecting(3);
    c.set("ready");
    expect(c.rejoins).toBe(0);
    expect(h.reports).toEqual([{ stuck: "connecting:2", resends: 1, rejoins: 0, readyMs: CHECK_MS + 100 }]);
    expect(h.pending()).toBe(0);
  });

  it("leaves and joins again when repeating the datagram does not help (prod 12-22: rejoining alone never did)", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.connecting(2);
    const freshJoin = checkAfter(UDP_STUCK_MS);
    h.advance(freshJoin);
    // Out of the channel first: only then does Discord answer the join with a voice server.
    expect(c.payloads).toEqual([{ op: 4, d: { guild_id: c.guildId, channel_id: null, self_deaf: true, self_mute: false } }]);
    expect(c.rejoins).toBe(0);
    h.advance(LEAVE_MS);
    expect(c.rejoins).toBe(1);
    h.advance(400);
    c.connecting(0);
    c.set("ready");
    expect(h.reports).toEqual([{ stuck: "connecting:2", resends: 2, rejoins: 1, readyMs: freshJoin + LEAVE_MS + 400 }]);
    expect(h.pending()).toBe(0);
  });

  it("keeps the error of the handshake it gives up from the player, which would end the session over it", () => {
    const h = harness();
    const c = new FakeConnection();
    const errors: Error[] = [];
    c.on("error", (error) => errors.push(error));
    guardVoiceReady(c, h.report, h.deps);
    const networking = c.connecting(2);
    networking.emit("error", new Error("a real one"));
    h.advance(checkAfter(UDP_STUCK_MS));
    networking.emit("error", new Error("Cannot perform IP discovery - socket closed"));
    expect(errors.map((e) => e.message)).toEqual(["a real one"]);
  });

  it("still joins again when the old handshake is answered just as the bot leaves", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    const networking = c.connecting(2);
    h.advance(checkAfter(UDP_STUCK_MS) + 80);
    networking.emit("stateChange", { code: 2 }, { code: 4 });
    networking.emit("close", 4006);
    expect([c.state.status, c.rejoins]).toEqual(["connecting", 0]);
    h.advance(LEAVE_MS);
    expect(c.rejoins).toBe(1);
  });

  it("keeps the handshake it has while the gateway refuses the leave, and tries again later", () => {
    const h = harness();
    const c = new FakeConnection();
    c.gatewayUp = false;
    guardVoiceReady(c, h.report, h.deps);
    const networking = c.connecting(2);
    h.advance(checkAfter(UDP_STUCK_MS) + LEAVE_MS);
    expect([c.payloads.length, c.rejoins, isLeavingToRejoin(c.guildId, h.deps.now)]).toEqual([1, 0, false]);
    networking.emit("stateChange", { code: 2 }, { code: 4 });
    expect(c.state.status).toBe("ready");
    expect(h.reports[0]).toMatchObject({ rejoins: 0 });
  });

  it("stops after MAX_REJOINS and reports a connection that never got ready once the player gives up", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    h.advance((checkAfter(STEP_STUCK_MS) + LEAVE_MS) * (MAX_REJOINS + 2));
    expect(c.rejoins).toBe(MAX_REJOINS);
    // Still listening: the player waits for the connection until GIVE_UP_MS.
    expect(h.reports).toEqual([]);
    h.advance(GIVE_UP_MS);
    expect(h.reports).toEqual([{ stuck: "signalling", resends: 0, rejoins: MAX_REJOINS, readyMs: null }]);
    expect(h.pending()).toBe(0);
    c.set("ready");
    expect(h.reports).toHaveLength(1);
  });

  it("measures a connection that gets ready late, after the last fresh join", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    h.advance(90_000);
    c.set("ready");
    expect(h.reports).toEqual([{ stuck: "signalling", resends: 0, rejoins: MAX_REJOINS, readyMs: 90_000 }]);
  });

  it("gives a slow connection that is still moving its time instead of throwing its progress away", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    for (const code of [0, 1, 3]) {
      h.advance(STEP_STUCK_MS - CHECK_MS);
      c.connecting(code);
    }
    h.advance(1_000);
    c.set("ready");
    expect(c.rejoins).toBe(0);
    expect(h.reports).toEqual([{ stuck: "connecting:0", resends: 0, rejoins: 0, readyMs: 3 * (STEP_STUCK_MS - CHECK_MS) + 1_000 }]);
  });

  it("joins afresh when any other step does not move", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.connecting(1);
    h.advance(checkAfter(STEP_STUCK_MS) - CHECK_MS);
    expect(c.payloads).toHaveLength(0);
    h.advance(CHECK_MS + LEAVE_MS);
    expect(c.rejoins).toBe(1);
    expect(c.sent).toHaveLength(0);
  });

  it("leaves a disconnected connection to the player's own rejoin logic, and helps it once it hangs again", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.set("disconnected");
    h.advance(STEP_STUCK_MS * 2);
    expect(c.payloads).toHaveLength(0);
    c.connecting(2);
    h.advance(CHECK_MS);
    expect(c.sent).toHaveLength(1);
  });

  it("does not join again when the session ended while it was leaving (/stop)", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.connecting(2);
    h.advance(checkAfter(UDP_STUCK_MS));
    expect(c.payloads).toHaveLength(1);
    c.set("destroyed");
    h.advance(GIVE_UP_MS);
    expect(c.rejoins).toBe(0);
    expect(h.reports).toEqual([{ stuck: "connecting:2", resends: 2, rejoins: 1, readyMs: null }]);
    expect(h.pending()).toBe(0);
  });

  it("a destroyed connection that was never slow reports nothing", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    h.advance(1_000);
    c.set("destroyed");
    expect(h.reports).toEqual([]);
    expect(h.pending()).toBe(0);
  });

  it("watches a connection once, and one that is ready already not at all", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    guardVoiceReady(c, h.report, h.deps);
    expect(h.pending()).toBe(1);
    const ready = new FakeConnection();
    ready.set("ready");
    guardVoiceReady(ready, h.report, h.deps);
    expect(h.pending()).toBe(1);
  });

  it("survives a connection that throws", () => {
    const h = harness();
    const c = new FakeConnection();
    c.adapter.sendPayload = () => {
      throw new Error("gone");
    };
    guardVoiceReady(c, h.report, h.deps);
    expect(() => h.advance(GIVE_UP_MS)).not.toThrow();
    expect(h.reports).toHaveLength(1);
    expect(h.pending()).toBe(0);
  });
});

describe("keepQueueOnFreshJoin", () => {
  /** discord-player's dispatch: listeners first, then its own handler unless a listener took it and it is unlocked. */
  function player() {
    const events = new EventEmitter();
    let locked = false;
    const deleted: string[] = [];
    return {
      events,
      lockVoiceStateHandler: () => void (locked = true),
      unlockVoiceStateHandler: () => void (locked = false),
      deleted,
      voiceState(guildId: string, id: string, from: string | null, to: string | null) {
        const guild = { id: guildId, client: { user: { id: "bot" } } };
        const taken = events.emit("voiceStateUpdate", {}, { id, channelId: from, guild }, { id, channelId: to, guild });
        if (taken && !locked) return;
        if (id === "bot" && from && !to) deleted.push(guildId);
      }
    };
  }

  function leavingConnection() {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.connecting(2);
    h.advance(checkAfter(UDP_STUCK_MS));
    return { h, c };
  }

  it("hides the leave of a fresh join from the player once, and no other leave", () => {
    const p = player();
    const { h, c } = leavingConnection();
    keepQueueOnFreshJoin(p, h.deps.now);
    p.voiceState("another-guild", "bot", "v", null);
    p.voiceState(c.guildId, "someone", "v", null);
    expect(p.deleted).toEqual(["another-guild"]);
    p.voiceState(c.guildId, "bot", "v", null);
    expect(p.deleted).toEqual(["another-guild"]);
    // Other listeners of the same change (/follow) can still tell whose leave it was.
    expect(isLeavingToRejoin(c.guildId, h.deps.now)).toBe(true);
    // A member disconnecting the bot after that is a real loss.
    p.voiceState(c.guildId, "bot", null, "v");
    p.voiceState(c.guildId, "bot", "v", null);
    expect(p.deleted).toEqual(["another-guild", c.guildId]);
  });

  it("takes a leave for a real one once the connection is ready or the wait is long over", () => {
    const p = player();
    const ready = leavingConnection();
    keepQueueOnFreshJoin(p, ready.h.deps.now);
    ready.c.set("ready");
    p.voiceState(ready.c.guildId, "bot", "v", null);
    const late = leavingConnection();
    const q = player();
    keepQueueOnFreshJoin(q, () => late.h.deps.now() + 60_000);
    q.voiceState(late.c.guildId, "bot", "v", null);
    expect([p.deleted, q.deleted]).toEqual([[ready.c.guildId], [late.c.guildId]]);
  });
});
