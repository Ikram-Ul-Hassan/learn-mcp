import { env, exports } from "cloudflare:workers";
import { vi } from "vitest";

/**
 * Plays the AI app, the browser and Google, so a test can run the whole
 * sign-in against our real Worker without the internet.
 */
export const BASE = "http://localhost:5173";
export const RESOURCE = `${BASE}/mcp`;
export const CLIENT_ID = "https://claude.ai/oauth/test-client.json";
export const REDIRECT_URI = "https://claude.ai/api/mcp/auth_callback";

export interface Person {
  id: string;
  name: string;
  email: string;
}

export const base64url = (data: Uint8Array | string): string =>
  btoa(typeof data === "string" ? data : String.fromCharCode(...data)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/** Replace the outside world: Google's token endpoint and the app's CIMD document. */
export function mockInternet(person: () => Person) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new Request(input, init).url;
    if (url === CLIENT_ID) {
      return Response.json({
        client_id: CLIENT_ID,
        client_name: "Claude <test>",
        redirect_uris: [REDIRECT_URI],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      });
    }
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      const { id, name, email } = person();
      const now = Math.floor(Date.now() / 1000);
      const claims = {
        iss: "https://accounts.google.com",
        aud: "test-google-client-id",
        sub: id,
        name,
        email,
        email_verified: true,
        iat: now,
        exp: now + 3600,
      };
      const idToken = `${base64url('{"alg":"none"}')}.${base64url(JSON.stringify(claims))}.${base64url("sig")}`;
      return Response.json({ access_token: "google-access", id_token: idToken, token_type: "Bearer", expires_in: 3600 });
    }
    throw new Error(`Unexpected outside request: ${url}`);
  });
}

let nextAddress = 1;

/** A browser with cookies and its own IP address, so tests don't share a rate limit. It doesn't follow redirects by itself. */
export class Browser {
  private cookies = new Map<string, string>();
  private address = `203.0.113.${nextAddress++}`;

  get cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  async open(url: string, form?: Record<string, string>, origin = BASE): Promise<Response> {
    const headers = new Headers({ accept: "text/html", "sec-fetch-mode": "navigate", "cf-connecting-ip": this.address });
    if (this.cookies.size) headers.set("cookie", this.cookieHeader);
    if (form) headers.set("origin", origin);
    const response = await exports.default.fetch(
      new Request(new URL(url, BASE), {
        method: form ? "POST" : "GET",
        headers,
        body: form ? new URLSearchParams(form) : undefined,
        redirect: "manual",
      }),
    );
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair!.indexOf("=");
      this.cookies.set(pair!.slice(0, at), pair!.slice(at + 1));
    }
    return response;
  }
}

export const locationOf = (response: Response): URL => new URL(response.headers.get("location") ?? "missing:", BASE);
export const queryOf = (url: URL): string => url.search.slice(1);

const VERIFIER = "a-test-pkce-verifier-that-is-at-least-43-characters-long";

/** Where an AI app sends the browser to begin. */
export async function authorizeUrl(changes: Record<string, string> = {}): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER));
  const query = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    scope: "openid offline_access mcp:tools",
    state: "app-state",
    resource: RESOURCE,
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: "S256",
    ...changes,
  });
  return `/api/auth/oauth2/authorize?${query}`;
}

/** From "connect" to the page after Google: /consent, or /select-company. */
export async function signIn(browser: Browser, changes: Record<string, string> = {}): Promise<URL> {
  const signInUrl = locationOf(await browser.open(await authorizeUrl(changes)));
  const toGoogle = locationOf(await browser.open("/sign-in", { oauth_query: queryOf(signInUrl) }));
  const state = toGoogle.searchParams.get("state") ?? "";
  return locationOf(await browser.open(`/api/auth/callback/google?code=google-code&state=${encodeURIComponent(state)}`));
}

export function requestToken(body: Record<string, string>): Promise<Response> {
  return exports.default.fetch(
    new Request(`${BASE}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: CLIENT_ID, resource: RESOURCE, ...body }),
    }),
  );
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
}

/** Press Allow and swap the code for tokens. */
export async function allowAndGetTokens(browser: Browser, consentUrl: URL): Promise<Tokens> {
  const back = locationOf(await browser.open("/consent", { oauth_query: queryOf(consentUrl), decision: "allow" }));
  const response = await requestToken({
    grant_type: "authorization_code",
    code: back.searchParams.get("code") ?? "",
    redirect_uri: REDIRECT_URI,
    code_verifier: VERIFIER,
  });
  if (!response.ok) throw new Error(`Token request failed: ${response.status} ${await response.text()}`);
  return response.json();
}

export function claimsOf(token: string): Record<string, unknown> {
  return JSON.parse(atob(token.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/")));
}

/** The user row Better Auth made for this person. */
export async function userIdOf(person: Person): Promise<string> {
  const row = await env.AUTH_DB.prepare(`SELECT "id" FROM "user" WHERE "email" = ?1`).bind(person.email).first<{ id: string }>();
  if (!row) throw new Error(`No user for ${person.email}`);
  return row.id;
}

/** Sign one person in from start to end, and return their access token. */
export async function tokenFor(person: Person): Promise<string> {
  const internet = mockInternet(() => person);
  try {
    const browser = new Browser();
    const next = await signIn(browser);
    if (next.pathname !== "/consent") throw new Error(`Expected /consent, got ${next.pathname}`);
    return (await allowAndGetTokens(browser, next)).access_token;
  } finally {
    internet.mockRestore();
  }
}
