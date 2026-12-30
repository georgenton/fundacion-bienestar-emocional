BEGIN;
CREATE TABLE "NoteTemplate" (
  id uuid PRIMARY KEY,
  "centerId" uuid NOT NULL REFERENCES "Center"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "familyId" uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  name text NOT NULL,
  fields jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'array' AND jsonb_array_length(fields) BETWEEN 1 AND 12),
  "publishedAt" timestamptz(3),
  "retiredAt" timestamptz(3),
  "lastRequest" uuid NOT NULL,
  fingerprint text NOT NULL,
  CHECK ("retiredAt" IS NULL OR "publishedAt" IS NOT NULL),
  UNIQUE ("centerId", "familyId", version)
);
CREATE INDEX "NoteTemplate_centerId_publishedAt_idx" ON "NoteTemplate" ("centerId", "publishedAt");
CREATE UNIQUE INDEX one_enabled_note_template ON "NoteTemplate" ("centerId", "familyId")
  WHERE "publishedAt" IS NOT NULL AND "retiredAt" IS NULL;
ALTER TABLE "NoteTemplate" ENABLE ROW LEVEL SECURITY;
CREATE POLICY center_scope ON "NoteTemplate" USING ("centerId" = fbe_current_center());

CREATE FUNCTION protect_note_template() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Template versions are retained'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 OR NEW."publishedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'A new template must be a draft';
    END IF;
  ELSIF (NEW.id,NEW."centerId",NEW."familyId",NEW.version) IS DISTINCT FROM
        (OLD.id,OLD."centerId",OLD."familyId",OLD.version) OR NEW.revision <> OLD.revision + 1 OR
        (OLD."publishedAt" IS NOT NULL AND (
          (NEW.name,NEW.fields,NEW."publishedAt") IS DISTINCT FROM (OLD.name,OLD.fields,OLD."publishedAt") OR
          OLD."retiredAt" IS NOT NULL OR NEW."retiredAt" IS NULL)) OR
        (OLD."publishedAt" IS NULL AND NEW."publishedAt" IS NOT NULL AND
          (NEW.name,NEW.fields) IS DISTINCT FROM (OLD.name,OLD.fields)) THEN
    RAISE EXCEPTION 'Template state or identity change denied';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_template BEFORE INSERT OR UPDATE OR DELETE ON "NoteTemplate"
  FOR EACH ROW EXECUTE FUNCTION protect_note_template();

-- NULL denotes the existing narrative contract. Keep original versions and text byte-for-byte.
ALTER TABLE "ClinicalNote" ADD COLUMN "templateId" uuid REFERENCES "NoteTemplate"(id) ON DELETE RESTRICT,
  ADD COLUMN answers jsonb,
  ADD CONSTRAINT note_form_pair CHECK (("templateId" IS NULL) = (answers IS NULL));
CREATE INDEX "ClinicalNote_templateId_idx" ON "ClinicalNote" ("templateId");

CREATE FUNCTION protect_note_answers() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE definition "NoteTemplate"%ROWTYPE;
BEGIN
  IF TG_OP='UPDATE' AND (NEW."templateId" IS DISTINCT FROM OLD."templateId" OR
       (OLD.status IN ('IN_REVIEW','VALIDATED') AND NEW.answers IS DISTINCT FROM OLD.answers)) THEN
    RAISE EXCEPTION 'The note keeps its original template and reviewed answers';
  END IF;
  IF NEW."templateId" IS NULL THEN RETURN NEW; END IF;
  SELECT f.* INTO definition FROM "NoteTemplate" f
    JOIN "Encounter" e ON e.id = NEW."encounterId"
    JOIN "CareCase" c ON c.id = e."caseId" AND c."centerId" = f."centerId"
    WHERE f.id = NEW."templateId" AND f."publishedAt" IS NOT NULL AND c.synthetic
      AND (TG_OP = 'UPDATE' OR f."retiredAt" IS NULL) FOR SHARE OF f;
  IF NOT FOUND OR NEW."templateVersion" <> definition.name || ' · v' || definition.version
      OR jsonb_typeof(NEW.answers) <> 'array' OR jsonb_array_length(NEW.answers) <> jsonb_array_length(definition.fields) THEN
    RAISE EXCEPTION 'Invalid center or template version';
  END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(definition.fields) WITH ORDINALITY AS spec(field, i)
      CROSS JOIN LATERAL (SELECT NEW.answers->(i::int - 1) AS value) a
    WHERE jsonb_typeof(a.value) <> 'string' OR
      (NEW.status IN ('IN_REVIEW','VALIDATED') AND (field->>'required')::boolean AND btrim(a.value #>> '{}') = '')
  ) THEN RAISE EXCEPTION 'Invalid structured answers'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_note_answers BEFORE INSERT OR UPDATE ON "ClinicalNote"
  FOR EACH ROW EXECUTE FUNCTION protect_note_answers();

DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fbe_runtime') THEN
    REVOKE ALL ON "NoteTemplate" FROM fbe_runtime;
    GRANT SELECT, INSERT, UPDATE ON "NoteTemplate" TO fbe_runtime;
    GRANT UPDATE (answers) ON "ClinicalNote" TO fbe_runtime;
  END IF;
END $$;
COMMIT;
