BEGIN;

CREATE TABLE "CenterCopilot" (
  "centerId" uuid PRIMARY KEY REFERENCES "Center"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  prepare boolean NOT NULL DEFAULT false,
  organize boolean NOT NULL DEFAULT false,
  review boolean NOT NULL DEFAULT false,
  question boolean NOT NULL DEFAULT false,
  history boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

ALTER TABLE "CenterCopilot" ENABLE ROW LEVEL SECURITY;
CREATE POLICY center_scope ON "CenterCopilot" USING ("centerId" = fbe_current_center())
  WITH CHECK ("centerId" = fbe_current_center());

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fbe_runtime') THEN
    REVOKE ALL ON "CenterCopilot" FROM fbe_runtime;
    GRANT SELECT, INSERT, UPDATE ON "CenterCopilot" TO fbe_runtime;
  END IF;
END $$;

COMMIT;
