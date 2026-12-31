BEGIN;
-- A public receipt has no authenticated registrar. Keep the historical rule
-- for every prior channel, and check the stronger portal invariant separately.
ALTER TABLE "RightsIntake" DROP CONSTRAINT "RightsIntake_channel_check",
  ALTER COLUMN "registeredById" DROP NOT NULL,
  ADD CONSTRAINT intake_channel CHECK (channel IN ('PORTAL','PHONE','IN_PERSON','WRITTEN','PUBLIC')),
  ADD CONSTRAINT intake_author CHECK (("registeredById" IS NULL) = (channel = 'PUBLIC'));

CREATE TABLE "RightsChallenge" (
  "centerId" uuid NOT NULL DEFAULT fbe_center_default() REFERENCES "Center"(id) ON DELETE RESTRICT,
  "issueKey" uuid NOT NULL,
  contact text NOT NULL,
  origin text NOT NULL,
  binding text NOT NULL,
  verifier text NOT NULL,
  "issuedAt" timestamptz(3) NOT NULL,
  "expiresAt" timestamptz(3) NOT NULL,
  "usedAt" timestamptz(3),
  "intakeId" uuid,
  receipt text,
  denied text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY ("centerId","issueKey"),
  UNIQUE ("centerId","intakeId"),
  FOREIGN KEY ("centerId","intakeId") REFERENCES "RightsIntake"("centerId",id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CHECK ("issuedAt" < "expiresAt" AND cardinality(denied) <= 3),
  CHECK (("usedAt" IS NULL) = ("intakeId" IS NULL) AND ("usedAt" IS NULL) = (receipt IS NULL)),
  CHECK ("usedAt" >= "issuedAt" AND "usedAt" < "expiresAt")
);

CREATE TABLE "RightsThrottle" (
  "centerId" uuid NOT NULL DEFAULT fbe_center_default() REFERENCES "Center"(id) ON DELETE RESTRICT,
  scope text NOT NULL,
  emissions timestamptz(3)[] NOT NULL DEFAULT '{}',
  failures timestamptz(3)[] NOT NULL DEFAULT '{}',
  "blockedUntil" timestamptz(3),
  PRIMARY KEY ("centerId",scope)
);
ALTER TABLE "RightsChallenge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RightsThrottle" ENABLE ROW LEVEL SECURITY;
CREATE POLICY center_scope ON "RightsChallenge" USING ("centerId" = fbe_current_center()) WITH CHECK ("centerId" = fbe_current_center());
CREATE POLICY center_scope ON "RightsThrottle" USING ("centerId" = fbe_current_center()) WITH CHECK ("centerId" = fbe_current_center());
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fbe_runtime') THEN
    REVOKE ALL ON "RightsChallenge","RightsThrottle" FROM fbe_runtime;
    GRANT SELECT, INSERT ON "RightsChallenge","RightsThrottle" TO fbe_runtime;
    GRANT UPDATE ("usedAt","intakeId",receipt,denied) ON "RightsChallenge" TO fbe_runtime;
    GRANT UPDATE (emissions,failures,"blockedUntil") ON "RightsThrottle" TO fbe_runtime;
  END IF;
END $$;
COMMIT;
