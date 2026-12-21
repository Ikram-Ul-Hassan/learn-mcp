-- Written by hand. Better Auth's schema lets the same person be added to a
-- company twice, which would leave two roles to choose from. One row per
-- person per company keeps the role check clear.
create unique index "member_organizationId_userId_uidx" on "member" ("organizationId", "userId");
