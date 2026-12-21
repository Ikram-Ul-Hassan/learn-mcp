/**
 * Fetches Client ID Metadata Documents (CIMD).
 *
 * With CIMD an AI app's client_id is a URL, and our server fetches that URL to
 * learn the app's name and redirect addresses. The URL comes from a stranger,
 * so this is a classic SSRF risk: tricking a server into calling an address the
 * attacker chose.
 *
 * Better Auth's own fetcher (@better-auth/cimd/node) checks the IP address it
 * connects to, but it is for Node.js. A Worker's fetch() can't see or pin that
 * address. So we use a stricter rule instead: only documents under /oauth/ on
 * the hosts below, not pages where those sites show their users' own content.
 * To support another AI app, add its host here in a reviewed change.
 */
const ALLOWED_HOSTS: ReadonlySet<string> = new Set(["claude.ai", "chatgpt.com"]);

export function isAllowedMetadataUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    url.port === "" && // empty means the default, 443
    url.username === "" &&
    url.password === "" &&
    ALLOWED_HOSTS.has(url.hostname) &&
    url.pathname.startsWith("/oauth/")
  );
}

/**
 * The transport cimd() uses for the document and for the app's public keys
 * (its jwks_uri). Better Auth adds its own time and size limits on top.
 */
export async function fetchClientMetadata(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  // Checked here as well as in cimd(), because cimd() doesn't check jwks_uri.
  if (!isAllowedMetadataUrl(url)) throw new Error("Client metadata address is not on the allowlist");
  const response = await fetch(url, {
    method: "GET",
    headers: init?.headers,
    signal: init?.signal,
    // "manual" returns the redirect instead of following it. (Workers reject "error".)
    redirect: "manual",
  });
  // 304 Not Modified is not a redirect: it means "your cached copy is still good".
  if (response.status >= 300 && response.status < 400 && response.status !== 304) {
    throw new Error(`Client metadata fetch refused a redirect (HTTP ${response.status})`);
  }
  return response;
}
