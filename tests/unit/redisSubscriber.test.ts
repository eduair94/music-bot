import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";

/**
 * A tiny Redis stand-in that behaves like the real server where it matters
 * here: once a connection has run SUBSCRIBE, any other command (the ready
 * check's INFO included) is refused with Redis' own error.
 */
function fakeRedis() {
  const subscribed = new Set<string>();
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    let inSubscriberMode = false;
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        const parsed = parseCommand(buffer);
        if (!parsed) break;
        buffer = buffer.slice(parsed.consumed);
        const [name, ...args] = parsed.args;
        const command = name.toLowerCase();
        if (command === "subscribe") {
          inSubscriberMode = true;
          for (const channel of args) {
            subscribed.add(channel);
            socket.write(`*3\r\n$9\r\nsubscribe\r\n$${Buffer.byteLength(channel)}\r\n${channel}\r\n:${subscribed.size}\r\n`);
          }
        } else if (command === "quit") {
          socket.end("+OK\r\n");
        } else if (command === "ping") {
          socket.write("+PONG\r\n");
        } else if (inSubscriberMode) {
          socket.write(
            `-ERR Can't execute '${command}': only (P|S)SUBSCRIBE / (P|S)UNSUBSCRIBE / PING / QUIT / RESET are allowed in this context\r\n`
          );
        } else if (command === "info") {
          const info = "# Persistence\r\nloading:0\r\n";
          socket.write(`$${Buffer.byteLength(info)}\r\n${info}\r\n`);
        } else {
          socket.write("+OK\r\n");
        }
      }
    });
  });
  return {
    subscribed,
    listen: () =>
      new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port))),
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      })
  };
}

/** One RESP array command off the front of `buffer`, or null when it is not all there yet. */
function parseCommand(buffer: string): { args: string[]; consumed: number } | null {
  if (!buffer.startsWith("*")) return null;
  let at = buffer.indexOf("\r\n");
  if (at < 0) return null;
  const count = Number(buffer.slice(1, at));
  at += 2;
  const args: string[] = [];
  for (let i = 0; i < count; i++) {
    const end = buffer.indexOf("\r\n", at);
    if (end < 0) return null;
    const length = Number(buffer.slice(at + 1, end));
    const start = end + 2;
    if (buffer.length < start + length + 2) return null;
    args.push(buffer.slice(start, start + length));
    at = start + length + 2;
  }
  return { args, consumed: at };
}

describe("the shared Redis subscriber", () => {
  let server: ReturnType<typeof fakeRedis> | null = null;

  afterEach(async () => {
    const { closeRedis } = await import("../../shared/services/redis");
    await closeRedis().catch(() => undefined);
    await server?.close();
    server = null;
  });

  it("keeps every listener when a second one subscribes while the connection is still being set up", async () => {
    server = fakeRedis();
    const port = await server.listen();
    process.env.REDIS_URL = `redis://127.0.0.1:${port}`;
    const { getRedisSubscriber } = await import("../../shared/services/redis");
    const subscriber = getRedisSubscriber();
    const errors: string[] = [];
    subscriber.on("error", (error: Error) => errors.push(error.message));

    // On a bot start the settings listener subscribes first (that opens the
    // connection) and a module's listener subscribes a moment later, while
    // ioredis is still running its connection handshake.
    let second: Promise<unknown> | null = null;
    subscriber.once("connect", () => {
      second = subscriber.subscribe("bypass:games:results");
    });
    const first = subscriber.subscribe("bypass:settings");

    await expect(first).resolves.toBeDefined();
    await expect.poll(() => second).not.toBeNull();
    await expect(second).resolves.toBeDefined();
    expect(errors).toEqual([]);
    expect([...server.subscribed].sort()).toEqual(["bypass:games:results", "bypass:settings"]);
    expect(subscriber.status).toBe("ready");
  });
});
