import type { Membership } from "./companies";

/**
 * The three small pages a person sees while connecting an AI app: sign in,
 * choose a company, and consent. Plain HTML forms with no JavaScript, so the
 * security policy below can forbid scripts completely.
 */

/** Make text safe to put in HTML. App and company names are chosen by other people. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const STYLE = `
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { max-width: 26rem; margin: 12vh auto; padding: 0 1rem; line-height: 1.5; }
  button { font: inherit; padding: .6rem 1rem; margin: .25rem .25rem .25rem 0; cursor: pointer; }
  code { overflow-wrap: anywhere; }`;

function page(title: string, body: string, status = 200): Response {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${escapeHtml(title)}</title><style>${STYLE}</style></head>
<body><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      // No scripts, and no other site may show this page in a frame (clickjacking).
      // form-action must allow https: and localhost, because Chrome also applies
      // it to the redirect after the form: to Google, or back to the AI app.
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; " +
        "form-action 'self' https: http://localhost:* http://127.0.0.1:*",
      "x-content-type-options": "nosniff",
      // Keeps the signed query out of other sites' logs. ("no-referrer" would
      // turn a form's Origin header into "null" and break our origin check.)
      "referrer-policy": "same-origin",
    },
  });
}

/** An app can call itself anything. A very long name could push our warnings off the screen. */
const shortName = (name: string): string => (name.length > 60 ? `${name.slice(0, 60)}…` : name);

/** Carries the signed OAuth request from one page to the next. */
const queryField = (oauthQuery: string): string =>
  `<input type="hidden" name="oauth_query" value="${escapeHtml(oauthQuery)}">`;

export function signInPage(oauthQuery: string): Response {
  return page(
    "Sign in to Stockroom Notes",
    `<p>An AI app wants to connect to your notes. Sign in to continue.</p>
     <form method="post" action="/sign-in">${queryField(oauthQuery)}<button>Continue with Google</button></form>`,
  );
}

export function selectCompanyPage(oauthQuery: string, companies: Membership[]): Response {
  const buttons = companies
    .map((company) => `<button name="org_id" value="${escapeHtml(company.orgId)}">${escapeHtml(company.orgName)}</button>`)
    .join("");
  return page(
    "Choose a company",
    `<p>This connection will work with one company only. To use another one, connect again.</p>
     <form method="post" action="/select-company">${queryField(oauthQuery)}${buttons}</form>`,
  );
}

export interface ConsentDetails {
  /** The name the app gave itself. A claim, not proof. */
  clientName: string;
  /** Where the answer is sent. This is what the user should check. */
  returnsTo: string;
  /** Set for CIMD apps: the host that publishes the app's document. */
  identifiedBy: string | null;
  companyName: string;
  userEmail: string;
  scopes: string[];
}

const SCOPE_TEXT: Record<string, string> = {
  openid: "Know which account you signed in with",
  offline_access: "Stay connected until you disconnect it",
  "mcp:tools": "Read, create and delete your notes",
};

export function consentPage(oauthQuery: string, details: ConsentDetails): Response {
  const scopes = details.scopes.map((scope) => `<li>${escapeHtml(SCOPE_TEXT[scope] ?? scope)}</li>`).join("");
  const identity = details.identifiedBy
    ? `<p>The app is identified by <strong>${escapeHtml(details.identifiedBy)}</strong>.</p>`
    : "<p><strong>This app registered itself, so its name is not verified.</strong></p>";
  return page(
    "Allow this connection?",
    `<p>An app calling itself <strong>${escapeHtml(shortName(details.clientName))}</strong> wants to use Stockroom Notes.</p>
     ${identity}
     <p>You will be sent back to <code>${escapeHtml(details.returnsTo)}</code>.</p>
     <p>Signed in as ${escapeHtml(details.userEmail)}, for <strong>${escapeHtml(details.companyName)}</strong>.</p>
     <p>It will be able to:</p><ul>${scopes}</ul>
     <form method="post" action="/consent">${queryField(oauthQuery)}
       <button name="decision" value="allow">Allow</button><button name="decision" value="deny">Deny</button></form>`,
  );
}

export function errorPage(message: string, status = 400): Response {
  return page("We couldn't continue", `<p>${escapeHtml(message)}</p>`, status);
}
