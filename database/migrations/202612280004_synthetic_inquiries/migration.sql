BEGIN;
ALTER TABLE "Person" ADD COLUMN "documentKey" text, ADD COLUMN "administrativeVersion" integer NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX "Person_centerId_documentKey_key" ON "Person" ("centerId","documentKey");
CREATE TABLE "BookingInquiry" (
  "centerId" uuid NOT NULL REFERENCES "Center"(id) ON DELETE RESTRICT,
  "requestId" uuid NOT NULL,
  fingerprint text NOT NULL,
  "optionKey" text NOT NULL,
  "startsAt" timestamptz(3) NOT NULL,
  modality "AppointmentModality" NOT NULL,
  quote text NOT NULL,
  "amountMinor" integer NOT NULL CHECK ("amountMinor" >= 0),
  "documentKey" text NOT NULL,
  email text NOT NULL CHECK (email LIKE '%@example.test'),
  represented boolean NOT NULL,
  "createdAt" timestamptz(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  PRIMARY KEY ("centerId","requestId")
);
CREATE INDEX "BookingInquiry_centerId_createdAt_idx" ON "BookingInquiry" ("centerId","createdAt");
ALTER TABLE "BookingInquiry" ENABLE ROW LEVEL SECURITY;
CREATE POLICY center_scope ON "BookingInquiry" USING ("centerId" = fbe_current_center())
  WITH CHECK ("centerId" = fbe_current_center());
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fbe_runtime') THEN
    REVOKE ALL ON "BookingInquiry" FROM fbe_runtime;
    GRANT SELECT, INSERT ON "BookingInquiry" TO fbe_runtime;
  END IF;
END $$;

-- Preserve the scope and grants of the existing boolean-only occupancy check.
CREATE OR REPLACE FUNCTION fbe_professional_occupied(professional_id uuid, starts_at timestamptz,
  occupied_until timestamptz, exclude_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM "CenterMembership" m WHERE m."centerId" = fbe_current_center()
      AND m."accountId" = professional_id AND m.status = 'ACTIVE'
  ) AND EXISTS (
    SELECT FROM "Appointment" a JOIN "CareCase" c ON c.id = a."caseId"
    WHERE a."professionalId" = professional_id AND
      (a.status = 'CONFIRMED' OR (a.status = 'HELD' AND a."holdExpiresAt" > statement_timestamp()))
      AND a."startsAt" < occupied_until AND a."occupiedUntil" > starts_at
      AND (a.id IS DISTINCT FROM exclude_id OR c."centerId" <> fbe_current_center())
  )
$$;
COMMIT;
