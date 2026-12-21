import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";
import { adminAc, memberAc } from "better-auth/plugins/organization/access";
import { fetchClientMetadata, isAllowedMetadataUrl } from "./client-metadata";
import { ensureCompany, findMembership, listMemberships } from "./companies";

/** The access-token claim that carries the company the user chose when they connected. */
export const ORG_CLAIM = "https://stockroom.example/org_id";

/** The one permission this server's tools need. */
export const TOOLS_SCOPE = "mcp:tools";

export interface AuthConfig {
  db: D1Database;
  /** This server's own address, such as https://learn-mcp-step-04.<subdomain>.workers.dev */
  baseURL: string;
  secret: string;
  googleClientId: string;
  googleClientSecret: string;
  /** Lets work finish after the response is sent (the Worker's waitUntil). */
  runInBackground?: (promise: Promise<unknown>) => void;
}

/** The address of the MCP endpoint. Tokens are issued for this address only. */
export const mcpResource = (baseURL: string): string => new URL("/mcp", baseURL).href;

/**
 * Better Auth: our sign-in server.
 *
 * Call this once per REQUEST, never at module level. A Worker may not use one
 * request's database work inside another request, so a shared instance can hang.
 */
export function createAuth(config: AuthConfig) {
  const { db } = config;

  const options = {
    appName: "Stockroom Notes",
    // Used to build every URL: the issuer, the endpoints and Google's callback.
    baseURL: config.baseURL,
    basePath: "/api/auth",
    // Signs cookies and encrypts the private signing key kept in D1.
    secret: config.secret,
    // D1 holds sign-in data only: users, sessions, companies, clients, tokens.
    database: db,

    // Google is the only way in, so we never store or hash a password.
    socialProviders: {
      google: {
        clientId: config.googleClientId,
        clientSecret: config.googleClientSecret,
        // Always show Google's account chooser, so a shared computer doesn't pick for you.
        prompt: "select_account",
      },
    },

    // Better Auth keeps Google's own tokens in the account table. Encrypt them there.
    account: { encryptOAuthTokens: true },

    // /token hands out session JWTs signed with the same key as access tokens. We don't use it, so it is off.
    disabledPaths: ["/token"],

    // Counted in D1, because each copy of the Worker has its own memory.
    rateLimit: { enabled: true, storage: "database" },

    advanced: {
      // Cloudflare sets this header itself, so a caller can't fake their address in it.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      ...(config.runInBackground ? { backgroundTasks: { handler: config.runInBackground } } : {}),
    },

    databaseHooks: {
      session: {
        create: {
          // Runs at every sign-in: the first one creates the personal company.
          before: async (session, context) => {
            const user = await context?.context.internalAdapter.findUserById(session.userId);
            if (!user) throw new APIError("UNAUTHORIZED", { message: "Unknown user" });
            const companies = await ensureCompany(db, user);
            // One company: choose it now. More than one: the user picks on /select-company.
            const activeOrganizationId = companies.length === 1 ? companies[0]!.orgId : null;
            return { data: { ...session, activeOrganizationId } };
          },
        },
      },
    },

    plugins: [
      // Makes the signing key, signs access tokens and publishes the public key at /api/auth/jwks.
      jwt({ disableSettingJwtHeader: true }),

      // Companies, members and roles.
      organization({
        // Two roles only. The plugin's default has a third one, "owner".
        roles: { admin: adminAc, member: memberAc },
        creatorRole: "admin",
        // Companies come from ensureCompany(), not from a public endpoint.
        allowUserToCreateOrganization: false,
        // Only the owner of the invited email address can accept an invitation.
        requireEmailVerificationOnInvitation: true,
      }),

      // The OAuth server for AI apps, plus the protected-resource metadata they look for.
      mcp({
        resource: mcpResource(config.baseURL),
        loginPage: "/sign-in",
        consentPage: "/consent",
        // openid: who the user is. offline_access: refresh tokens. mcp:tools: use this server's tools.
        scopes: ["openid", "offline_access", TOOLS_SCOPE],
        // People only. This leaves out client_credentials (machines with no user).
        grantTypes: ["authorization_code", "refresh_token"],
        accessTokenExpiresIn: 60 * 60,
        refreshTokenExpiresIn: 60 * 60 * 24 * 30,
        // A refresh token works once. Using an old one again is treated as theft.
        refreshTokenReuseInterval: 0,
        // We build Better Auth per request, so remember across requests that /mcp is already in the table.
        resourceSeedScope: "process",

        // Dynamic Client Registration: the fallback for apps without CIMD.
        // Anyone can call it, so it is rate limited and every new app still needs the user's consent.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        rateLimit: { register: { window: 60, max: 5 } },
        // Signed-in users can't create or edit OAuth clients or resources by hand.
        clientPrivileges: async () => false,
        resourcePrivileges: async () => false,

        // Which company is this connection for?
        postLogin: {
          page: "/select-company",
          shouldRedirect: async ({ user, session, isContinuation }) => {
            const companies = await listMemberships(db, user.id);
            const chosen = companies.some((company) => company.orgId === session.activeOrganizationId);
            // Ask when nothing valid is chosen, and on each new connection if there is a real choice.
            return !chosen || (!isContinuation && companies.length > 1);
          },
          // Consent is stored per company, and this ID reaches the token below.
          consentReferenceId: async ({ user, session }) => {
            const orgId = session.activeOrganizationId;
            if (typeof orgId !== "string" || !(await findMembership(db, user.id, orgId))) {
              throw new APIError("FORBIDDEN", { message: "Choose a company you belong to." });
            }
            return orgId;
          },
        },

        // Runs whenever a token is issued, refreshes included. Throwing stops the token,
        // so someone removed from the company can't renew their access.
        customAccessTokenClaims: async ({ user, referenceId }) => {
          if (!user || !referenceId || !(await findMembership(db, user.id, referenceId))) {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_grant",
              error_description: "The user no longer belongs to this company.",
            });
          }
          return { [ORG_CLAIM]: referenceId };
        },
      }),

      // Client ID Metadata Documents: how Claude and ChatGPT identify themselves.
      cimd({
        metadataProfile: "mcp-2026-07-28",
        fetchClientMetadataResource: fetchClientMetadata,
        isMetadataDocumentUrlAllowed: isAllowedMetadataUrl,
      }),
    ],
  } satisfies BetterAuthOptions;

  return betterAuth(options);
}

export type Auth = ReturnType<typeof createAuth>;
