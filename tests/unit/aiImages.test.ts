import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aspectRatio, generateImage, imageProviders, imagesConfigured } from "../../services/ai/images";

const PNG = Buffer.from("fake-image");
const b64 = PNG.toString("base64");

const veniceOk = (headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ images: [b64] }), { status: 200, headers: { "content-type": "application/json", ...headers } });
const openaiOk = () => new Response(JSON.stringify({ data: [{ b64_json: b64 }] }), { status: 200 });

const fetchMock = vi.fn<typeof fetch>();
const calledHosts = () => fetchMock.mock.calls.map(([url]) => new URL(String(url)).host);
const bodyOf = (i: number) => JSON.parse(String(fetchMock.mock.calls[i][1]?.body));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  delete process.env.VENICE_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.VENICE_IMAGE_MODEL;
  delete process.env.OPENAI_IMAGE_MODEL;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.VENICE_API_KEY;
  delete process.env.OPENAI_API_KEY;
});

const request = { prompt: "a poster", width: 1024, height: 1536, quality: "medium" as const, format: "jpeg" as const };

describe("image providers", () => {
  it("tries OpenAI before Venice and skips providers without a key", () => {
    expect(imagesConfigured()).toBe(false);
    process.env.VENICE_API_KEY = "vk";
    expect(imageProviders().map((p) => p.name)).toEqual(["venice"]);
    process.env.OPENAI_API_KEY = "sk";
    expect(imageProviders().map((p) => p.name)).toEqual(["openai", "venice"]);
  });

  it("keeps Venice last whichever keys are set", () => {
    process.env.OPENAI_API_KEY = "sk";
    process.env.VENICE_API_KEY = "vk";
    expect(imageProviders().at(-1)?.name).toBe("venice");
  });

  it("turns pixel sizes into Venice aspect ratios", () => {
    expect(aspectRatio(1024, 1536)).toBe("2:3");
    expect(aspectRatio(1024, 1024)).toBe("1:1");
    expect(aspectRatio(1536, 1024)).toBe("3:2");
  });
});

describe("generateImage", () => {
  it("uses OpenAI when it answers and never calls Venice", async () => {
    process.env.VENICE_API_KEY = "vk";
    process.env.OPENAI_API_KEY = "sk";
    fetchMock.mockResolvedValueOnce(openaiOk());
    const result = await generateImage(request);
    expect(result).toMatchObject({ provider: "openai", model: "gpt-image-2.6-sunburst" });
    expect(result.image.equals(PNG)).toBe(true);
    expect(calledHosts()).toEqual(["api.openai.com"]);
    expect(bodyOf(0)).toMatchObject({ size: "1024x1536", quality: "medium", output_format: "jpeg" });
  });

  it("falls back to Venice when OpenAI errors", async () => {
    process.env.VENICE_API_KEY = "vk";
    process.env.OPENAI_API_KEY = "sk";
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "credit_balance_exhausted" } }), { status: 429 }));
    fetchMock.mockResolvedValueOnce(veniceOk());
    const result = await generateImage(request);
    expect(result).toMatchObject({ provider: "venice", model: "gpt-image-2-6-sunburst" });
    expect(calledHosts()).toEqual(["api.openai.com", "api.venice.ai"]);
    expect(bodyOf(1)).toMatchObject({ aspect_ratio: "2:3", resolution: "1K", quality: "medium", format: "jpeg", safe_mode: true });
  });

  it("uses Venice alone when it is the only key", async () => {
    process.env.VENICE_API_KEY = "vk";
    fetchMock.mockResolvedValueOnce(veniceOk());
    expect((await generateImage(request)).provider).toBe("venice");
    expect(calledHosts()).toEqual(["api.venice.ai"]);
  });

  it("treats a blurred or flagged Venice image as a failure", async () => {
    process.env.VENICE_API_KEY = "vk";
    process.env.OPENAI_API_KEY = "sk";
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    fetchMock.mockResolvedValueOnce(veniceOk({ "x-venice-is-blurred": "true" }));
    await expect(generateImage(request)).rejects.toThrow(/venice: Venice returned a blurred or flagged image/);
  });

  it("falls back when OpenAI hangs past the timeout", async () => {
    process.env.VENICE_API_KEY = "vk";
    process.env.OPENAI_API_KEY = "sk";
    fetchMock.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        })
    );
    fetchMock.mockResolvedValueOnce(veniceOk());
    expect((await generateImage({ ...request, timeoutMs: 20 })).provider).toBe("venice");
  });

  it("asks both providers for a transparent background", async () => {
    process.env.VENICE_API_KEY = "vk";
    process.env.OPENAI_API_KEY = "sk";
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    fetchMock.mockResolvedValueOnce(veniceOk());
    await generateImage({ ...request, format: "png", transparent: true });
    expect(bodyOf(0)).toMatchObject({ background: "transparent", output_format: "png" });
    expect(bodyOf(1)).toMatchObject({ transparent_background: true, format: "png" });
  });

  it("reports every provider's error when none answers", async () => {
    process.env.VENICE_API_KEY = "vk";
    process.env.OPENAI_API_KEY = "sk";
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "credit_balance_exhausted" } }), { status: 429 }));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "down" }), { status: 503 }));
    await expect(generateImage(request)).rejects.toThrow(/openai: OpenAI 429: credit_balance_exhausted; venice: Venice 503: down/);
  });

  it("refuses without any key", async () => {
    await expect(generateImage(request)).rejects.toThrow(/No image provider/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
