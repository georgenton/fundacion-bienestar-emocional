BEGIN;
CREATE TABLE "RightsIntake" (
  "centerId" uuid NOT NULL DEFAULT fbe_center_default(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  reference text NOT NULL,
  category text NOT NULL CHECK (category IN ('ACCESS','RECTIFICATION','ERASURE','OBJECTION','PORTABILITY','RESTRICTION')),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 1200),
  channel text NOT NULL CHECK (channel IN ('PORTAL','PHONE','IN_PERSON','WRITTEN')),
  "receivedAt" timestamptz(3) NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "registeredById" uuid NOT NULL,
  applicant text NOT NULL CHECK (length(btrim(applicant)) BETWEEN 1 AND 120),
  represented text CHECK (length(btrim(represented)) BETWEEN 1 AND 120),
  "verifiedAt" timestamptz(3),
  "verifiedById" uuid,
  verification text CHECK (verification IN ('IN_PERSON','ASSISTED_REVIEW')),
  "readerId" uuid,
  "readerPersonId" uuid,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  PRIMARY KEY ("centerId", id),
  FOREIGN KEY ("centerId","registeredById") REFERENCES "CenterMembership"("centerId","accountId") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("centerId","verifiedById") REFERENCES "CenterMembership"("centerId","accountId") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("centerId","readerId") REFERENCES "CenterMembership"("centerId","accountId") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("centerId","readerPersonId") REFERENCES "Person"("centerId",id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CHECK ("receivedAt" <= "createdAt"),
  CHECK (("verifiedById" IS NULL) = ("verifiedAt" IS NULL) AND ("verifiedAt" IS NULL) = (verification IS NULL)),
  CHECK (("readerId" IS NULL) = ("readerPersonId" IS NULL)),
  CHECK ((channel = 'PORTAL' AND "readerId" IS NOT NULL AND "readerId" = "registeredById")
    OR (channel <> 'PORTAL' AND ("readerId" IS NULL OR "verifiedAt" IS NOT NULL)))
);
CREATE UNIQUE INDEX "RightsIntake_centerId_reference_key" ON "RightsIntake"("centerId",reference);
CREATE INDEX "RightsIntake_centerId_receivedAt_id_idx" ON "RightsIntake"("centerId","receivedAt",id);
CREATE INDEX "RightsIntake_centerId_readerId_readerPersonId_idx" ON "RightsIntake"("centerId","readerId","readerPersonId");

CREATE TABLE "RightsOperation" (
  "centerId" uuid NOT NULL DEFAULT fbe_center_default(),
  "actorId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  fingerprint text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('SUBMIT','REGISTER','EDIT','VERIFY','LINK')),
  "intakeId" uuid NOT NULL,
  revision integer NOT NULL,
  "occurredAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("centerId","actorId","requestId"),
  FOREIGN KEY ("centerId","actorId") REFERENCES "CenterMembership"("centerId","accountId") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("centerId","intakeId") REFERENCES "RightsIntake"("centerId",id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RightsOperation_centerId_intakeId_revision_key" ON "RightsOperation"("centerId","intakeId",revision);
ALTER TABLE "RightsIntake" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RightsOperation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY center_scope ON "RightsIntake" USING ("centerId" = fbe_current_center()) WITH CHECK ("centerId" = fbe_current_center());
CREATE POLICY center_scope ON "RightsOperation" USING ("centerId" = fbe_current_center()) WITH CHECK ("centerId" = fbe_current_center());
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fbe_runtime') THEN
    REVOKE ALL ON "RightsIntake","RightsOperation" FROM fbe_runtime;
    GRANT SELECT,INSERT ON "RightsIntake","RightsOperation" TO fbe_runtime;
    GRANT UPDATE (description,category,"receivedAt",revision,"verifiedById","verifiedAt",verification,"readerId","readerPersonId") ON "RightsIntake" TO fbe_runtime;
  END IF;
END $$;
COMMIT;
