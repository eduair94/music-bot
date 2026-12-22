/** The request's JSON, or undefined when it is larger than `maxBytes` or not JSON. Stops reading at the limit, whatever the headers say. */
export async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  if (!request.body || Number(request.headers.get("content-length") ?? 0) > maxBytes) return undefined;
  const reader = request.body.getReader();
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      size += next.value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return undefined;
      }
      chunks.push(next.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}
