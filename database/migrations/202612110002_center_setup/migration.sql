BEGIN;

CREATE TABLE "CenterProvisioner" (
  "accountId" uuid PRIMARY KEY REFERENCES "UserAccount"(id) ON DELETE CASCADE
);

CREATE TABLE "CenterSetup" (
  "centerId" uuid PRIMARY KEY REFERENCES "Center"(id) ON DELETE RESTRICT,
  "ownerId" uuid NOT NULL,
  "brandName" text NOT NULL CHECK (length("brandName") BETWEEN 2 AND 64),
  "brandColor" text NOT NULL CHECK ("brandColor" ~ '^#[0-9a-f]{6}$'),
  timezone text NOT NULL DEFAULT 'America/Guayaquil' CHECK (timezone = 'America/Guayaquil'),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "CenterSetup_centerId_ownerId_fkey" FOREIGN KEY ("centerId", "ownerId")
    REFERENCES "CenterMembership" ("centerId", "accountId") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "CenterSetup_centerId_ownerId_key" ON "CenterSetup" ("centerId", "ownerId");

ALTER TABLE "AccountInvitation"
  ADD COLUMN "revokedAt" timestamp(3),
  ADD COLUMN "acceptedById" uuid,
  ADD COLUMN "requestKey" uuid,
  ADD COLUMN fingerprint text,
  ADD CONSTRAINT "AccountInvitation_centerId_acceptedById_fkey" FOREIGN KEY ("centerId", "acceptedById")
    REFERENCES "CenterMembership" ("centerId", "accountId") ON DELETE RESTRICT,
  ADD CONSTRAINT "AccountInvitation_single_use" CHECK (("usedAt" IS NULL OR "revokedAt" IS NULL)
    AND ("acceptedById" IS NULL OR "usedAt" IS NOT NULL)
    AND (("requestKey" IS NULL) = (fingerprint IS NULL)));

CREATE UNIQUE INDEX "AccountInvitation_centerId_invitedByAccountId_requestKey_key"
  ON "AccountInvitation" ("centerId", "invitedByAccountId", "requestKey");

-- Platform grants are installed only by the owner of the disposable database.
-- This function is the runtime's only way to create an active trial center.
CREATE FUNCTION fbe_setup_center(
  account_id uuid, center_slug text, center_name text, center_kind "CenterKind",
  brand_name text, brand_color text, request_fingerprint text, provide_care boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  center_id uuid;
  person_id uuid;
  contact record;
  previous record;
  grant_count integer;
BEGIN
  SELECT u.name, u.email INTO contact
  FROM "CenterProvisioner" p JOIN "UserAccount" a ON a.id = p."accountId"
  JOIN "user" u ON u.id = a."authUserId"
  WHERE a.id = account_id AND a.status = 'ACTIVE' AND u."twoFactorEnabled" = true
    AND u.email ~ '^[^@]+@example[.]test$'
  FOR SHARE OF p, a, u;
  IF NOT FOUND THEN RAISE EXCEPTION 'CENTER_CREATION_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF center_slug !~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'
    OR center_slug = 'fundacion' OR length(center_name) NOT BETWEEN 3 AND 100
    OR (center_kind = 'PRIVATE_PRACTICE' AND NOT provide_care)
  THEN RAISE EXCEPTION 'CENTER_SETUP_INVALID' USING ERRCODE = '23514'; END IF;

  INSERT INTO "Center" (slug, name, kind, status, "trialOnly")
    VALUES (center_slug, center_name, center_kind, 'ACTIVE', true)
    ON CONFLICT (slug) DO NOTHING RETURNING id INTO center_id;
  IF center_id IS NULL THEN
    SELECT c.id, s."ownerId", s.fingerprint, c.status INTO previous
    FROM "Center" c JOIN "CenterSetup" s ON s."centerId" = c.id WHERE c.slug = center_slug;
    IF FOUND AND previous."ownerId" = account_id AND previous.fingerprint = request_fingerprint
      AND previous.status = 'ACTIVE'
      AND EXISTS (SELECT FROM "CenterMembership" m WHERE m."centerId" = previous.id
        AND m."accountId" = account_id AND m.status = 'ACTIVE')
    THEN RETURN previous.id; END IF;
    RAISE EXCEPTION 'CENTER_SETUP_CONFLICT' USING ERRCODE = '23505';
  END IF;

  INSERT INTO "Person" ("centerId", "displayName", "contactEmail", "updatedAt")
    VALUES (center_id, contact.name, contact.email, now()) RETURNING id INTO person_id;
  INSERT INTO "CenterMembership" ("centerId", "accountId", "personId") VALUES (center_id, account_id, person_id);
  INSERT INTO "CenterSetup" ("centerId", "ownerId", "brandName", "brandColor", fingerprint)
    VALUES (center_id, account_id, brand_name, brand_color, request_fingerprint);
  INSERT INTO "AccountRole" ("centerId", "accountId", "roleId")
    SELECT center_id, account_id, id FROM "Role" WHERE code = 'OPERATIONS_ADMIN' OR (provide_care AND code = 'PROFESSIONAL');
  GET DIAGNOSTICS grant_count = ROW_COUNT;
  IF grant_count <> (CASE WHEN provide_care THEN 2 ELSE 1 END) THEN
    RAISE EXCEPTION 'CENTER_SETUP_ROLE_MISSING';
  END IF;
  INSERT INTO "AuditEvent" ("centerId", "actorAccountId", action, "resourceType", "resourceId", decision, "reasonCode")
    VALUES (center_id, account_id, 'CENTER_CREATE', 'Center', center_id::text, 'ALLOWED', 'AUTHORIZED_PLATFORM_TRIAL');
  RETURN center_id;
END $$;

REVOKE ALL ON FUNCTION fbe_setup_center(uuid,text,text,"CenterKind",text,text,text,boolean) FROM PUBLIC;

-- The runtime can check the local responsibility without reading owner IDs.
CREATE FUNCTION fbe_center_member_removable(account_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT fbe_current_center() IS NOT NULL AND NOT EXISTS (
    SELECT FROM public."CenterSetup"
    WHERE "centerId" = fbe_current_center() AND "ownerId" = account_id
  )
$$;
REVOKE ALL ON FUNCTION fbe_center_member_removable(uuid) FROM PUBLIC;

-- Preserve the schema 8 entry point and its grants. Enforce responsibility
-- inside the write as well as in the application's explanatory conflict.
CREATE OR REPLACE FUNCTION fbe_revoke_center_membership(account_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public."CenterMembership" SET status = 'REVOKED', "revokedAt" = coalesce("revokedAt", clock_timestamp())
  WHERE "centerId" = fbe_current_center() AND "accountId" = account_id
    AND fbe_center_member_removable(account_id);
  RETURN FOUND;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fbe_runtime') THEN
    REVOKE ALL ON "CenterProvisioner", "CenterSetup" FROM fbe_runtime;
    GRANT SELECT ON "CenterProvisioner" TO fbe_runtime;
    GRANT SELECT ("centerId", "brandName", "brandColor", timezone, currency) ON "CenterSetup" TO fbe_runtime;
    GRANT EXECUTE ON FUNCTION fbe_setup_center(uuid,text,text,"CenterKind",text,text,text,boolean) TO fbe_runtime;
    GRANT EXECUTE ON FUNCTION fbe_center_member_removable(uuid) TO fbe_runtime;
  END IF;
END $$;

COMMIT;
