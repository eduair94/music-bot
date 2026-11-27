import { describe, expect, it } from "vitest";
import { pushSupported, urlBase64ToUint8Array } from "./push-client";

describe("urlBase64ToUint8Array", () => {
  it("decodes a VAPID public key to its 65 raw bytes", () => {
    const key = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
    const bytes = urlBase64ToUint8Array(key);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBe(65);
    expect(bytes[0]).toBe(4); // uncompressed EC point
  });
});

describe("pushSupported", () => {
  it("is false outside a browser with service workers and push", () => {
    expect(pushSupported()).toBe(false);
  });
});
