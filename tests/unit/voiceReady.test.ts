import { describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { guardVoiceReady, GIVE_UP_MS, READY_WAIT_MS, MAX_REJOINS, type SlowVoice } from "../../services/voiceReady";

/** A voice connection as discord-voip shapes it: a state with a status, networking with a code, rejoin(). */
class FakeConnection extends EventEmitter {
  state: { status: string; networking?: { state: { code: number } } } = { status: "signalling" };
  rejoins = 0;
  rejoinResult = true;
  rejoin(): boolean {
    this.rejoins++;
    if (this.rejoinResult) this.set({ status: "signalling" });
    return this.rejoinResult;
  }
  set(next: { status: string; networking?: { state: { code: number } } }): void {
    const old = this.state;
    this.state = next;
    this.emit("stateChange", old, next);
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

describe("guardVoiceReady", () => {
  it("does nothing to a connection that gets ready in time, and reports nothing", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    h.advance(2_000);
    c.set({ status: "connecting", networking: { state: { code: 1 } } });
    h.advance(1_000);
    c.set({ status: "ready" });
    h.advance(READY_WAIT_MS * 5);
    expect(c.rejoins).toBe(0);
    expect(h.reports).toEqual([]);
    expect(h.pending()).toBe(0);
  });

  it("asks Discord again for a connection stuck connecting, and reports how long it took (prod 12-21: 2 new servers waited 2-3 min)", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.set({ status: "connecting", networking: { state: { code: 2 } } });
    h.advance(READY_WAIT_MS);
    expect(c.rejoins).toBe(1);
    expect(h.reports).toEqual([]);
    h.advance(1_500);
    c.set({ status: "connecting", networking: { state: { code: 0 } } });
    c.set({ status: "ready" });
    expect(h.reports).toEqual([{ stuck: "connecting:2", rejoins: 1, readyMs: READY_WAIT_MS + 1_500 }]);
    expect(h.pending()).toBe(0);
  });

  it("stops after MAX_REJOINS and reports a connection that never got ready once the player gives up", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    h.advance(READY_WAIT_MS * (MAX_REJOINS + 3));
    expect(c.rejoins).toBe(MAX_REJOINS);
    // Still listening: the player waits for the connection until GIVE_UP_MS.
    expect(h.reports).toEqual([]);
    h.advance(GIVE_UP_MS);
    expect(h.reports).toEqual([{ stuck: "signalling", rejoins: MAX_REJOINS, readyMs: null }]);
    expect(h.pending()).toBe(0);
    c.set({ status: "ready" });
    expect(h.reports).toHaveLength(1);
  });

  it("measures a connection that gets ready late, after the last rejoin", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    h.advance(70_000);
    expect(c.rejoins).toBe(MAX_REJOINS);
    c.set({ status: "ready" });
    expect(h.reports).toEqual([{ stuck: "signalling", rejoins: MAX_REJOINS, readyMs: 70_000 }]);
  });

  it("gives a connection that is still moving more time instead of throwing its progress away", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.set({ status: "connecting", networking: { state: { code: 1 } } });
    h.advance(READY_WAIT_MS);
    expect(c.rejoins).toBe(0);
    c.set({ status: "connecting", networking: { state: { code: 3 } } });
    h.advance(READY_WAIT_MS);
    expect(c.rejoins).toBe(0);
    c.set({ status: "ready" });
    expect(h.reports).toEqual([{ stuck: "connecting:1", rejoins: 0, readyMs: 2 * READY_WAIT_MS }]);
  });

  it("asks again for a connection that has not moved since the last check", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.set({ status: "connecting", networking: { state: { code: 1 } } });
    h.advance(READY_WAIT_MS);
    expect(c.rejoins).toBe(0);
    h.advance(READY_WAIT_MS);
    expect(c.rejoins).toBe(1);
  });

  it("leaves a disconnected connection to the player's own rejoin logic", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.set({ status: "disconnected" });
    h.advance(READY_WAIT_MS);
    expect(c.rejoins).toBe(0);
    // It comes back by itself later: the guard keeps watching, and asks again once it stops moving.
    c.set({ status: "connecting", networking: { state: { code: 3 } } });
    h.advance(READY_WAIT_MS);
    expect(c.rejoins).toBe(0);
    h.advance(READY_WAIT_MS);
    expect(c.rejoins).toBe(1);
  });

  it("stops watching a destroyed connection (a /stop while it waited) and reports the wait if it was slow", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    h.advance(READY_WAIT_MS);
    expect(c.rejoins).toBe(1);
    c.set({ status: "destroyed" });
    h.advance(READY_WAIT_MS * 4);
    expect(c.rejoins).toBe(1);
    expect(h.reports).toEqual([{ stuck: "signalling", rejoins: 1, readyMs: null }]);
    expect(h.pending()).toBe(0);
  });

  it("a destroyed connection that was never slow reports nothing", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.set({ status: "destroyed" });
    h.advance(READY_WAIT_MS * 4);
    expect(h.reports).toEqual([]);
    expect(h.pending()).toBe(0);
  });

  it("ignores a connection that is already ready, and one it already guards", () => {
    const h = harness();
    const ready = new FakeConnection();
    ready.state = { status: "ready" };
    guardVoiceReady(ready, h.report, h.deps);
    expect(h.pending()).toBe(0);
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    guardVoiceReady(c, h.report, h.deps);
    h.advance(READY_WAIT_MS);
    expect(c.rejoins).toBe(1);
  });

  it("a rejoin Discord refuses (adapter gone) is not retried and is reported when the player gives up", () => {
    const h = harness();
    const c = new FakeConnection();
    c.rejoinResult = false;
    guardVoiceReady(c, h.report, h.deps);
    h.advance(GIVE_UP_MS);
    expect(c.rejoins).toBe(1);
    expect(h.reports).toEqual([{ stuck: "signalling", rejoins: 1, readyMs: null }]);
    expect(h.pending()).toBe(0);
  });

  it("never throws into the caller when the connection misbehaves", () => {
    const h = harness();
    const c = new FakeConnection();
    c.rejoin = () => {
      throw new Error("boom");
    };
    guardVoiceReady(c, h.report, h.deps);
    expect(() => h.advance(READY_WAIT_MS * 4)).not.toThrow();
    expect(h.reports).toEqual([{ stuck: "signalling", rejoins: 0, readyMs: null }]);
  });

  it("a guard after a ready connection rejoined later (a move) starts fresh", () => {
    const h = harness();
    const c = new FakeConnection();
    guardVoiceReady(c, h.report, h.deps);
    c.set({ status: "ready" });
    // The player's own rejoin after a network drop: not our business once it was ready.
    c.set({ status: "signalling" });
    h.advance(READY_WAIT_MS * 4);
    expect(c.rejoins).toBe(0);
    expect(h.reports).toEqual([]);
  });
});
