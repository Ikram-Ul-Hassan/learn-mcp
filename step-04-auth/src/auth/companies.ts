/**
 * Companies (tenants) and memberships, read straight from the D1 tables that
 * Better Auth's organization plugin owns.
 */
export type Role = "admin" | "member";

export interface Membership {
  orgId: string;
  orgName: string;
  role: Role;
}

/** Every company this person belongs to now, oldest first. */
export async function listMemberships(db: D1Database, userId: string): Promise<Membership[]> {
  const { results } = await db
    .prepare(
      `SELECT o."id" AS orgId, o."name" AS orgName, m."role" AS role
         FROM "member" m JOIN "organization" o ON o."id" = m."organizationId"
        WHERE m."userId" = ?1
        ORDER BY m."createdAt", o."id"`,
    )
    .bind(userId)
    .all<{ orgId: string; orgName: string; role: string }>();
  return results.map((row) => ({ ...row, role: toRole(row.role) }));
}

/** This person's membership in one company, or null if they are not in it (any more). */
export async function findMembership(db: D1Database, userId: string, orgId: string): Promise<Membership | null> {
  const all = await listMemberships(db, userId);
  return all.find((membership) => membership.orgId === orgId) ?? null;
}

/**
 * Make sure a person belongs to at least one company, creating a personal one
 * on their first sign-in. They are its admin.
 *
 * Safe to run on every sign-in, and twice at once: the slug and the
 * membership are unique, so the second run changes nothing. batch() runs both statements as
 * one transaction, so we never keep a company without its admin.
 */
export async function ensureCompany(db: D1Database, user: { id: string; name: string }): Promise<Membership[]> {
  const existing = await listMemberships(db, user.id);
  if (existing.length > 0) return existing;

  const slug = `personal-${user.id}`;
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(`INSERT INTO "organization" ("id", "name", "slug", "createdAt") VALUES (?1, ?2, ?3, ?4) ON CONFLICT ("slug") DO NOTHING`)
      .bind(crypto.randomUUID(), `${user.name}'s company`, slug, now),
    db
      .prepare(
        `INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt")
         SELECT ?1, o."id", ?2, 'admin', ?3 FROM "organization" o WHERE o."slug" = ?4
         ON CONFLICT ("organizationId", "userId") DO NOTHING`,
      )
      .bind(crypto.randomUUID(), user.id, now, slug),
  ]);
  return listMemberships(db, user.id);
}

/** Anything that isn't exactly "admin" gets the smaller set of rights. */
function toRole(value: string): Role {
  return value === "admin" ? "admin" : "member";
}
