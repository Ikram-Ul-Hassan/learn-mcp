import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchClientMetadata, isAllowedMetadataUrl } from "../src/auth/client-metadata";

const URL_OK = "https://claude.ai/oauth/client.json";
afterEach(() => vi.restoreAllMocks());

/** Make the outside server answer with this response. */
const answer = (response: Response) => vi.spyOn(globalThis, "fetch").mockResolvedValue(response);

describe("fetchClientMetadata", () => {
  for (const status of [301, 302, 303, 307, 308]) {
    it(`refuses a ${status} redirect and never follows it`, async () => {
      const fetchSpy = answer(new Response(null, { status, headers: { location: "https://evil.example/client.json" } }));
      await expect(fetchClientMetadata(URL_OK)).rejects.toThrow(`HTTP ${status}`);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0]![1]).toMatchObject({ redirect: "manual" });
    });
  }

  it("lets 304 Not Modified through, and sends the If-None-Match that asks for it", async () => {
    const fetchSpy = answer(new Response(null, { status: 304, headers: { etag: '"v1"' } }));
    // "error" is what a caller might pass; Workers would reject it, so we always use "manual".
    const response = await fetchClientMetadata(URL_OK, { headers: { "if-none-match": '"v1"' }, redirect: "error" });
    expect(response.status).toBe(304);
    const init = fetchSpy.mock.calls[0]![1]!;
    expect(new Headers(init.headers).get("if-none-match")).toBe('"v1"');
    expect(init.redirect).toBe("manual");
  });

  it("returns a normal document", async () => {
    answer(Response.json({ client_id: URL_OK }));
    expect(await (await fetchClientMetadata(URL_OK)).json()).toEqual({ client_id: URL_OK });
  });

  it("refuses an address off the list before any request is sent", async () => {
    const fetchSpy = answer(new Response("{}"));
    for (const url of [
      "http://claude.ai/oauth/x",
      "https://claude.ai:8443/oauth/x",
      "https://user:pass@claude.ai/oauth/x",
      "https://claude.ai.evil.example/oauth/x",
      "https://evil.example/oauth/x",
      "https://127.0.0.1/oauth/x",
      "https://claude.ai/public/someones-page",
      "https://claude.ai/oauth/../public/someones-page",
      "not a url",
    ]) {
      expect(isAllowedMetadataUrl(url), url).toBe(false);
      await expect(fetchClientMetadata(url), url).rejects.toThrow("allowlist");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows the documents Claude, Claude Code and ChatGPT really use", () => {
    for (const url of [
      "https://claude.ai/oauth/mcp-oauth-client-metadata",
      "https://claude.ai/oauth/claude-code-client-metadata",
      "https://chatgpt.com/oauth/client.json",
      "https://chatgpt.com/oauth/jwks.json",
    ]) {
      expect(isAllowedMetadataUrl(url), url).toBe(true);
    }
  });
});
