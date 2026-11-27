import { beforeEach, describe, expect, it, vi } from "vitest";

const sendNotification = vi.fn();
vi.mock("web-push", () => ({ default: { sendNotification: (...args: unknown[]) => sendNotification(...args) } }));

import { createPushSender } from "../../services/releases/push";

const env = { VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", VAPID_SUBJECT: "mailto:support@example.com" } as NodeJS.ProcessEnv;
const sub = { userId: "u1", endpoint: "https://fcm.googleapis.com/fcm/send/1", keys: { p256dh: "k", auth: "a" }, userAgent: null, failures: 0 };
const payload = { title: "t", body: "b", icon: null, url: "https://x", tag: "x" };

describe("createPushSender", () => {
  beforeEach(() => sendNotification.mockReset());

  it("is null unless all three VAPID values are set", () => {
    expect(createPushSender({} as NodeJS.ProcessEnv)).toBeNull();
    expect(createPushSender({ ...env, VAPID_SUBJECT: " " })).toBeNull();
    expect(createPushSender(env)).toBeTypeOf("function");
  });

  it("sends the payload as JSON with the VAPID details", async () => {
    sendNotification.mockResolvedValue({ statusCode: 201 });
    expect(await createPushSender(env)!(sub, payload)).toBe("sent");
    const [target, body, options] = sendNotification.mock.calls[0];
    expect(target).toEqual({ endpoint: sub.endpoint, keys: sub.keys });
    expect(JSON.parse(body)).toEqual(payload);
    expect(options.vapidDetails).toEqual({ subject: "mailto:support@example.com", publicKey: "pub", privateKey: "priv" });
  });

  it("maps 404/410 to gone and other errors to failed", async () => {
    const send = createPushSender(env)!;
    sendNotification.mockRejectedValueOnce({ statusCode: 410 });
    expect(await send(sub, payload)).toBe("gone");
    sendNotification.mockRejectedValueOnce({ statusCode: 404 });
    expect(await send(sub, payload)).toBe("gone");
    sendNotification.mockRejectedValueOnce({ statusCode: 500 });
    expect(await send(sub, payload)).toBe("failed");
  });
});

describe("createPushSender endpoint allowlist", () => {
  it("never contacts a non-push host and reports it gone", async () => {
    sendNotification.mockReset();
    const send = createPushSender(env)!;
    expect(await send({ ...sub, endpoint: "https://169.254.169.254/latest" }, payload)).toBe("gone");
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
