import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { type Auth, createAuth } from "./auth";
import { listMemberships } from "./companies";
import { consentPage, errorPage, selectCompanyPage, signInPage } from "./pages";

const EXPIRED = "This sign-in link is not valid or has expired. Go back to your AI app and connect again.";

const MAX_REGISTRATION_BYTES = 16 * 1024;

/** Build Better Auth for this request, from this Worker's bindings. */
export function authFor(env: Env, ctx: ExecutionContext): Auth {
  if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) {
    throw new Error("BETTER_AUTH_SECRET is missing or shorter than 32 characters");
  }
  return createAuth({
    db: env.AUTH_DB,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    googleClientId: env.GOOGLE_CLIENT_ID,
    googleClientSecret: env.GOOGLE_CLIENT_SECRET,
    runInBackground: (promise) => ctx.waitUntil(promise),
  });
}

/** Answer every sign-in request. Returns null when the path isn't ours, so index.ts can carry on. */
export async function handleAuthRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response | null> {
  const { pathname } = new URL(request.url);

  // Better Auth serves its own endpoints and the discovery documents.
  if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
    if (pathname === "/api/auth/oauth2/register") {
      // Anyone may register an app, so don't let them fill our database with huge values.
      const body = await request.clone().arrayBuffer();
      if (body.byteLength > MAX_REGISTRATION_BYTES) return new Response("Registration is too large", { status: 413 });
    }
    return authFor(env, ctx).handler(request);
  }
  if (pathname === "/sign-in" || pathname === "/select-company" || pathname === "/consent") {
    const auth = authFor(env, ctx);
    if (request.method === "GET") return showPage(pathname, request, auth, env.AUTH_DB);
    if (request.method === "POST") return submitPage(pathname, request, auth, env.BETTER_AUTH_URL);
    return new Response(null, { status: 405, headers: { allow: "GET, POST" } });
  }
  return null;
}

async function showPage(pathname: string, request: Request, auth: Auth, db: D1Database): Promise<Response> {
  const oauthQuery = await verifiedQuery(new URL(request.url).search.slice(1), auth);
  if (!oauthQuery) return errorPage(EXPIRED);
  if (pathname === "/sign-in") return signInPage(oauthQuery);

  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return errorPage("You are not signed in. Go back to your AI app and connect again.", 401);
  const companies = await listMemberships(db, session.user.id);
  if (pathname === "/select-company") return selectCompanyPage(oauthQuery, companies);

  const company = companies.find((item) => item.orgId === session.session.activeOrganizationId);
  if (!company) return errorPage("Choose a company you belong to, then connect again.", 403);

  const params = new URLSearchParams(oauthQuery);
  const clientId = params.get("client_id") ?? "";
  const client = await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: request.headers });
  const redirectUri = params.get("redirect_uri") ?? "";
  return consentPage(oauthQuery, {
    clientName: client.client_name ?? "Unnamed app",
    returnsTo: URL.canParse(redirectUri) && new URL(redirectUri).host ? new URL(redirectUri).host : redirectUri,
    // Only a CIMD client has a URL as its ID. A self-registered one has random letters.
    identifiedBy: clientId.startsWith("https://") ? new URL(clientId).host : null,
    companyName: company.orgName,
    userEmail: session.user.email,
    scopes: (params.get("scope") ?? "").split(" ").filter(Boolean),
  });
}

async function submitPage(pathname: string, request: Request, auth: Auth, baseURL: string): Promise<Response> {
  // Browsers send Origin with every form post. Another site can't fake it, so
  // this stops a hostile page from pressing "Allow" for a signed-in user (CSRF).
  if (request.headers.get("origin") !== new URL(baseURL).origin) {
    return errorPage("This form was sent from another site.", 403);
  }
  const form = await request.formData();
  const oauthQuery = await verifiedQuery(String(form.get("oauth_query") ?? ""), auth);
  if (!oauthQuery) return errorPage(EXPIRED);

  if (pathname === "/sign-in") {
    return callAndRedirect(auth, request, baseURL, "/sign-in/social", {
      provider: "google",
      callbackURL: "/sign-in",
      oauth_query: oauthQuery,
    });
  }
  if (pathname === "/select-company") {
    // Better Auth refuses a company this person is not a member of.
    const chosen = await callAuth(auth, request, baseURL, "/organization/set-active", {
      organizationId: String(form.get("org_id") ?? ""),
    });
    if (!chosen.ok) return errorPage("You can't use that company.", 403);
    return callAndRedirect(auth, request, baseURL, "/oauth2/continue", { postLogin: true, oauth_query: oauthQuery });
  }
  // Anything except a clear "allow" is a no.
  const accept = form.get("decision") === "allow";
  return callAndRedirect(auth, request, baseURL, "/oauth2/consent", { accept, oauth_query: oauthQuery });
}

/**
 * Call one of Better Auth's own endpoints, as a browser would. Going through
 * auth.handler (not auth.api) keeps its rate limits and origin checks.
 */
function callAuth(auth: Auth, request: Request, baseURL: string, path: string, body: object): Promise<Response> {
  const headers = new Headers({ "content-type": "application/json", accept: "application/json" });
  for (const name of ["cookie", "origin", "user-agent", "cf-connecting-ip"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return auth.handler(
    new Request(new URL(`/api/auth${path}`, baseURL), { method: "POST", headers, body: JSON.stringify(body) }),
  );
}

/** Better Auth answers with { url }. Turn that into a browser redirect, and pass its cookies on. */
async function callAndRedirect(auth: Auth, request: Request, baseURL: string, path: string, body: object): Promise<Response> {
  const response = await callAuth(auth, request, baseURL, path, body);
  const result = response.ok ? ((await response.json()) as { url?: string }) : null;
  if (!result?.url) {
    console.warn("sign-in step failed", { path, status: response.status });
    return response.status === 429 ? errorPage("Too many attempts. Wait a minute and try again.", 429) : errorPage(EXPIRED);
  }
  const headers = new Headers({ location: result.url, "cache-control": "no-store" });
  for (const cookie of response.headers.getSetCookie()) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

/**
 * Return the signed OAuth request, or null if it was changed or has expired.
 * Only the signed parameters are kept, so anything added to the URL is ignored.
 */
async function verifiedQuery(raw: string, auth: Auth): Promise<string | null> {
  const params = new URLSearchParams(raw);
  const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
  const query = new URLSearchParams([...params].filter(([key]) => signed.has(key))).toString();
  const { secret } = await auth.$context;
  return (await verifyOAuthQueryParams(query, secret)) ? query : null;
}
