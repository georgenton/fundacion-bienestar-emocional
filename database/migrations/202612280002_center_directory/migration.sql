BEGIN;
-- Existing center RLS and runtime grants apply to the new columns. No legacy
-- account, service or center becomes public by adding the two forms.
ALTER TABLE "CenterCatalog"
  ADD COLUMN "profile" jsonb,
  ADD COLUMN "representative" jsonb,
  ADD COLUMN "revision" integer NOT NULL DEFAULT 0 CHECK ("revision" >= 0);
COMMIT;
