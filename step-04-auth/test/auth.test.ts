import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG_CLAIM } from "../src/auth/auth";
import { ensureCompany, listMemberships } from "../src/auth/companies";
import {
  allowAndGetTokens, authorizeUrl, BASE, Browser, claimsOf, locationOf, mockInternet,
  type Person, queryOf, REDIRECT_URI, requestToken, RESOURCE, signIn, userIdOf,
} from "./sign-in-flow";

const asha: Person = { id: "google-asha", name: "Asha", email: "asha@example.com" };
const bilal: Person = { id: "google-bilal", name: "Bilal", email: "bilal@example.com" };
// Someone who hasn't pressed Allow before: consent is remembered, so a repeat visit skips the page.
const newPerson = (name: string): Person => ({ id: `google-${name}`, name, email: `${name}@example.com` });
let person: Person;

beforeEach(() => {
  person = asha;
  mockInternet(() => person);
});
afterEach(() => vi.restoreAllMocks());

const getJson = async (path: string): Promise<any> => { // any: raw discovery JSON, checked by each assert
  const response = await exports.default.fetch(`${BASE}${path}`);
  expect(response.status).toBe(200);
  return response.json();
};

describe("discovery", () => {
  it("tells clients which sign-in server protects /mcp", async () => {
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const metadata = await getJson(path);
      expect(metadata.resource).toBe(RESOURCE);
      expect(metadata.authorization_servers).toEqual([`${BASE}/api/auth`]);
      expect(metadata.scopes_supported).toEqual(["mcp:tools"]);
    }
  });

  it("offers CIMD with public clients, PKCE, and DCR as the fallback", async () => {
    const metadata = await getJson("/.well-known/oauth-authorization-server/api/auth");
    expect(metadata.issuer).toBe(`${BASE}/api/auth`);
    // Claude uses CIMD only when it sees both of these.
    expect(metadata.client_id_metadata_document_supported).toBe(true);
    expect(metadata.token_endpoint_auth_methods_supported).toContain("none");
    expect(metadata.code_challenge_methods_supported).toEqual(["S256"]);
    expect(metadata.registration_endpoint).toBe(`${BASE}/api/auth/oauth2/register`);
    expect(metadata.grant_types_supported).not.toContain("client_credentials");
  });

  it("publishes only the public half of the signing key", async () => {
    const { keys } = await getJson("/api/auth/jwks");
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key).not.toHaveProperty("d");
  });
});

describe("the whole sign-in", () => {
  it("creates a personal company and issues a token for that company and /mcp only", async () => {
    const browser = new Browser();
    const next = await signIn(browser);
    expect(next.pathname).toBe("/consent"); // one company, so no question about which

    const html = await (await browser.open(next.href)).text();
    expect(html).toContain("claude.ai");
    expect(html).toContain("Asha&#39;s company");
    expect(html).toContain("Claude &lt;test&gt;"); // the app's name can't add HTML to our page

    const claims = claimsOf((await allowAndGetTokens(browser, next)).access_token);
    const userId = await userIdOf(asha);
    const [company, ...others] = await listMemberships(env.AUTH_DB, userId);
    expect(others).toEqual([]);
    expect(company).toMatchObject({ orgName: "Asha's company", role: "admin" });
    expect(claims.sub).toBe(userId);
    expect(claims[ORG_CLAIM]).toBe(company!.orgId);
    expect([claims.aud].flat()).toContain(RESOURCE);
  });

  it("asks which company when there are two, and refuses one the user is not in", async () => {
    const carol = newPerson("carol");
    const own = await signInOnce(carol);
    const other = await signInOnce(bilal);
    const carolId = await userIdOf(carol);
    person = carol;

    // Carol isn't in Bilal's company yet, so choosing it must fail.
    const outsider = new Browser();
    const consent = await signIn(outsider);
    const refused = await outsider.open("/select-company", { oauth_query: queryOf(consent), org_id: other });
    expect(refused.status).toBe(403);

    await env.AUTH_DB.prepare(
      `INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES ('m2', ?1, ?2, 'member', ?3)`,
    ).bind(other, carolId, new Date().toISOString()).run();

    const browser = new Browser();
    const choose = await signIn(browser);
    expect(choose.pathname).toBe("/select-company");
    const html = await (await browser.open(choose.href)).text();
    expect(html).toContain(own);
    expect(html).toContain(other);

    const consentUrl = locationOf(await browser.open("/select-company", { oauth_query: queryOf(choose), org_id: other }));
    expect(consentUrl.pathname).toBe("/consent");
    const tokens = await allowAndGetTokens(browser, consentUrl);
    expect(claimsOf(tokens.access_token)[ORG_CLAIM]).toBe(other);

    // Removed from the company: the next refresh must fail.
    await env.AUTH_DB.prepare(`DELETE FROM "member" WHERE "id" = 'm2'`).run();
    const refresh = await requestToken({ grant_type: "refresh_token", refresh_token: tokens.refresh_token });
    expect(refresh.status).toBe(400);
    expect(await refresh.json()).toMatchObject({ error: "invalid_grant" });
  });

  it("sends a refusal back to the app, with no code", async () => {
    person = newPerson("dina");
    const browser = new Browser();
    const consent = await signIn(browser);
    const back = locationOf(await browser.open("/consent", { oauth_query: queryOf(consent), decision: "deny" }));
    expect(back.origin + back.pathname).toBe(REDIRECT_URI);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.has("code")).toBe(false);
  });
});

it("lets an app without CIMD register itself, but still asks the user", async () => {
  person = newPerson("farah");
  const response = await exports.default.fetch(`${BASE}/api/auth/oauth2/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Old app", redirect_uris: ["https://old.example/cb"], token_endpoint_auth_method: "none" }),
  });
  expect(response.ok).toBe(true);
  const { client_id } = (await response.json()) as { client_id: string };
  const next = await signIn(new Browser(), { client_id, redirect_uri: "https://old.example/cb" });
  expect(next.pathname).toBe("/consent");
});

describe("redirect addresses", () => {
  let lastIp = 0;
  const register = (body: object): Promise<Response> =>
    exports.default.fetch(`${BASE}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": `198.51.100.${++lastIp}` },
      body: JSON.stringify({ client_name: "App", token_endpoint_auth_method: "none", ...body }),
    });

  it("must match the published one exactly", async () => {
    for (const redirect_uri of [`${REDIRECT_URI}/`, `${REDIRECT_URI}?x=1`, REDIRECT_URI.replace("claude.ai", "claude.ai.evil.example")]) {
      const to = locationOf(await new Browser().open(await authorizeUrl({ redirect_uri })));
      // Our own error page: the browser is never sent to the wrong address.
      expect(to.origin + to.pathname).toBe(`${BASE}/api/auth/error`);
    }
  });

  it("can't be registered as a script, plain http or with a fragment", async () => {
    for (const uri of ["javascript:alert(1)", "data:text/html,x", "http://evil.example/cb", "https://evil.example/cb#x"]) {
      expect((await register({ redirect_uris: [uri] })).status, uri).toBe(400);
    }
  });

  it("treat a * as an ordinary character, not a wildcard", async () => {
    const response = await register({ redirect_uris: ["https://*.example.com/cb"] });
    const { client_id } = (await response.json()) as { client_id: string };
    const to = locationOf(await new Browser().open(await authorizeUrl({ client_id, redirect_uri: "https://evil.example.com/cb" })));
    expect(to.pathname).toBe("/api/auth/error");
  });

  it("self-registration can't skip consent, ask for machine access or send huge data", async () => {
    const redirect_uris = ["https://app.example/cb"];
    expect((await register({ redirect_uris, skip_consent: true })).status).toBe(400);
    expect((await register({ redirect_uris, grant_types: ["client_credentials"] })).status).toBe(400);
    expect((await register({ redirect_uris, client_name: "x".repeat(20_000) })).status).toBe(413);
  });
});

describe("codes and refresh tokens", () => {
  it("need PKCE with S256", async () => {
    const changes: Record<string, string>[] = [{ code_challenge_method: "plain" }, { code_challenge: "" }];
    for (const change of changes) {
      const to = locationOf(await new Browser().open(await authorizeUrl(change)));
      expect(to.searchParams.get("error")).toBe("invalid_request");
    }
  });

  it("a stolen refresh token used again also ends the newer one", async () => {
    person = newPerson("hina");
    const browser = new Browser();
    const first = await allowAndGetTokens(browser, await signIn(browser));
    const refresh = (refresh_token: string) => requestToken({ grant_type: "refresh_token", refresh_token });
    const second = await refresh(first.refresh_token);
    expect(second.status).toBe(200);
    const { refresh_token: newer } = (await second.json()) as { refresh_token: string };
    expect((await refresh(first.refresh_token)).status).toBe(400);
    expect((await refresh(newer)).status).toBe(400);
  });
});

describe("things that must be refused", () => {
  it("a redirect address the app didn't publish", async () => {
    const response = await new Browser().open(await authorizeUrl({ redirect_uri: "https://evil.example/callback" }));
    expect(response.headers.get("location") ?? "").not.toContain("evil.example/callback?");
  });

  it("an app document from a host that isn't on our list, without fetching it", async () => {
    const response = await new Browser().open(await authorizeUrl({ client_id: "https://evil.example/client.json" }));
    expect(locationOf(response).pathname).not.toBe("/sign-in");
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("a consent form posted from another site, and a changed request", async () => {
    person = newPerson("ehsan");
    const browser = new Browser();
    const consent = await signIn(browser);
    const form = { oauth_query: queryOf(consent), decision: "allow" };
    expect((await browser.open("/consent", form, "https://evil.example")).status).toBe(403);
    const changed = { ...form, oauth_query: form.oauth_query.replace("app-state", "other-state") };
    expect((await browser.open("/consent", changed)).status).toBe(400);
  });

  it("too many sign-in attempts from one address", async () => {
    const browser = new Browser();
    const signInUrl = locationOf(await browser.open(await authorizeUrl()));
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await browser.open("/sign-in", { oauth_query: queryOf(signInUrl) })).status);
    expect(statuses).toEqual([303, 303, 303, 429]);
  });

  it("creating companies or OAuth clients through the public endpoints, and session JWTs", async () => {
    const browser = new Browser();
    await signIn(browser);
    expect((await browser.open("/api/auth/token")).status).toBe(404);
    const post = (path: string, body: object) =>
      exports.default.fetch(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE, cookie: browser.cookieHeader },
        body: JSON.stringify(body),
      });
    expect((await post("/organization/create", { name: "Mine", slug: "mine" })).status).toBe(403);
    expect((await post("/oauth2/create-client", { redirect_uris: ["https://a.example/cb"] })).status).toBe(401);
  });
});

it("ensureCompany makes one company even when two first sign-ins overlap", async () => {
  const now = new Date().toISOString();
  await env.AUTH_DB.prepare(
    `INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES ('u9','Zed','zed@example.com',1,?1,?1)`,
  ).bind(now).run();
  await Promise.all([1, 2, 3].map(() => ensureCompany(env.AUTH_DB, { id: "u9", name: "Zed" })));
  expect(await listMemberships(env.AUTH_DB, "u9")).toHaveLength(1);
});

/** Sign someone in and return the ID of their personal company. */
async function signInOnce(who: Person): Promise<string> {
  person = who;
  await signIn(new Browser());
  const [company] = await listMemberships(env.AUTH_DB, await userIdOf(who));
  return company!.orgId;
}
