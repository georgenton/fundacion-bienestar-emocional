BEGIN;

-- An upgrade alone never publishes a center, a service or a professional.
CREATE TABLE "CenterCatalog" (
  "centerId" uuid PRIMARY KEY REFERENCES "Center"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  published boolean NOT NULL DEFAULT false
);
ALTER TABLE "CenterCatalog" ENABLE ROW LEVEL SECURITY;
CREATE POLICY center_scope ON "CenterCatalog" USING ("centerId" = fbe_current_center())
  WITH CHECK ("centerId" = fbe_current_center());
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fbe_runtime') THEN
    REVOKE ALL ON "CenterCatalog" FROM fbe_runtime;
    GRANT SELECT, INSERT, UPDATE ON "CenterCatalog" TO fbe_runtime;
  END IF;
END $$;

ALTER TABLE "ServiceDefinition"
  ADD COLUMN published boolean NOT NULL DEFAULT false,
  ADD COLUMN "publicDescription" text NOT NULL DEFAULT '' CHECK (length("publicDescription") <= 500),
  ADD COLUMN "creationKey" uuid,
  ADD COLUMN "quotaPeriod" text,
  ADD COLUMN "quotaCount" integer,
  ADD CONSTRAINT "consistent_patient_quota" CHECK (
    ("quotaPeriod" IS NULL AND "quotaCount" IS NULL) OR
    ("quotaPeriod" IS NOT NULL AND "quotaPeriod" IN ('DAY','WEEK','MONTH')
      AND "quotaCount" IS NOT NULL AND "quotaCount" BETWEEN 1 AND 20)
  ),
  ADD CONSTRAINT "published_service" CHECK (NOT published OR (enabled AND length(trim("publicDescription")) > 0)),
  ADD CONSTRAINT "ServiceDefinition_centerId_creationKey_key" UNIQUE ("centerId", "creationKey");

ALTER TABLE "ServiceProfessional"
  ADD COLUMN "priceMinor" integer CHECK ("priceMinor" BETWEEN 0 AND 100000000);

COMMIT;
