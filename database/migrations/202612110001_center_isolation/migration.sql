BEGIN;

CREATE FUNCTION fbe_current_center() RETURNS uuid LANGUAGE sql STABLE
  SET search_path = pg_catalog
  AS $$ SELECT nullif(current_setting('fbe.center_id', true), '')::uuid $$;

-- Defaults support the historical Foundation bootstrap. Runtime reads and writes
-- still need a transaction-local scope, even if the default matches Foundation.
CREATE FUNCTION fbe_center_default() RETURNS uuid LANGUAGE sql STABLE
  SET search_path = pg_catalog, public
  AS $$ SELECT coalesce(fbe_current_center(), '291b5cb7-32dc-48a1-8988-538059a1bccb'::uuid) $$;

ALTER TABLE "Center" ADD COLUMN "trialOnly" boolean NOT NULL DEFAULT false;
ALTER TABLE "Center" DROP CONSTRAINT "Center_foundation_transition_check";
ALTER TABLE "Center" ADD CONSTRAINT "Center_activation_check" CHECK (
  (id = '291b5cb7-32dc-48a1-8988-538059a1bccb' AND slug = 'fundacion' AND kind = 'FOUNDATION' AND NOT "trialOnly")
  OR (id <> '291b5cb7-32dc-48a1-8988-538059a1bccb' AND slug <> 'fundacion' AND (status = 'DISABLED' OR "trialOnly"))
);

ALTER TABLE "UserAccount" ALTER COLUMN "personId" DROP NOT NULL;
CREATE OR REPLACE FUNCTION foundation_membership_from_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."personId" IS DISTINCT FROM OLD."personId" THEN
      RAISE EXCEPTION 'FOUNDATION_LEGACY_PERSON_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."personId" IS NOT NULL THEN
    INSERT INTO "CenterMembership" ("centerId", "accountId", "personId", "createdAt")
    VALUES ('291b5cb7-32dc-48a1-8988-538059a1bccb', NEW.id, NEW."personId", NEW."createdAt");
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER check_foundation_membership_person ON "CenterMembership";
DROP FUNCTION check_foundation_membership_person();

ALTER TABLE "AgendaRequest" DROP CONSTRAINT "AgendaRequest_pkey",
  ADD CONSTRAINT "AgendaRequest_pkey" PRIMARY KEY ("centerId", "actorId", key);
ALTER TABLE "FinanceCommand" DROP CONSTRAINT "FinanceCommand_pkey",
  ADD CONSTRAINT "FinanceCommand_pkey" PRIMARY KEY ("centerId", "actorId", key);
ALTER TABLE "ProfessionalHours" DROP CONSTRAINT "ProfessionalHours_pkey",
  ADD CONSTRAINT "ProfessionalHours_pkey" PRIMARY KEY ("centerId", "professionalId", weekday);
ALTER TABLE "ReminderPreference" DROP CONSTRAINT "ReminderPreference_pkey",
  ADD CONSTRAINT "ReminderPreference_pkey" PRIMARY KEY ("centerId", "accountId");
DROP INDEX "MoneyReceipt_reference_key";
CREATE UNIQUE INDEX "MoneyReceipt_centerId_reference_key" ON "MoneyReceipt" ("centerId", reference);

DO $$
DECLARE
  table_name text;
  scoped record;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['Person', 'CareCase', 'ServiceDefinition', 'ConsentTemplate', 'Practice', 'AccountInvitation', 'AuditEvent', 'MoneyReceipt', 'Settlement', 'FinanceCommand', 'AgendaRequest', 'ProfessionalHours', 'ProfessionalAbsence', 'ReminderPreference', 'CaseParticipant', 'AccountRole'] LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', table_name, table_name || '_foundation_transition_check');
    EXECUTE format('ALTER TABLE %I ALTER COLUMN "centerId" SET DEFAULT fbe_center_default()', table_name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY center_scope ON %I USING ("centerId" = fbe_current_center())', table_name);
  END LOOP;
  FOR scoped IN SELECT * FROM (VALUES
    ('ServiceProfessional', 'EXISTS (SELECT FROM "ServiceDefinition" p WHERE p."id" = "ServiceProfessional"."serviceId")'),
    ('ServiceTariff', 'EXISTS (SELECT FROM "ServiceDefinition" p WHERE p."id" = "ServiceTariff"."serviceId")'),
    ('CaseAssignment', 'EXISTS (SELECT FROM "CareCase" p WHERE p."id" = "CaseAssignment"."caseId")'),
    ('Appointment', 'EXISTS (SELECT FROM "CareCase" p WHERE p."id" = "Appointment"."caseId")'),
    ('ConsentRecord', 'EXISTS (SELECT FROM "CareCase" p WHERE p."id" = "ConsentRecord"."caseId")'),
    ('Encounter', 'EXISTS (SELECT FROM "CareCase" p WHERE p."id" = "Encounter"."caseId")'),
    ('ClinicalNote', 'EXISTS (SELECT FROM "Encounter" p WHERE p."id" = "ClinicalNote"."encounterId")'),
    ('NoteReview', 'EXISTS (SELECT FROM "ClinicalNote" p WHERE p."id" = "NoteReview"."noteId")'),
    ('ClinicalAddendum', 'EXISTS (SELECT FROM "ClinicalNote" p WHERE p."id" = "ClinicalAddendum"."noteId")'),
    ('PracticeChange', 'EXISTS (SELECT FROM "Practice" p WHERE p."id" = "PracticeChange"."practiceId")'),
    ('PracticeActivity', 'EXISTS (SELECT FROM "Practice" p WHERE p."id" = "PracticeActivity"."practiceId")'),
    ('AttachmentShare', 'EXISTS (SELECT FROM "PrivateAttachment" p WHERE p."id" = "AttachmentShare"."attachmentId")'),
    ('InformationRequest', 'EXISTS (SELECT FROM "CareCase" p WHERE p."id" = "InformationRequest"."caseId")'),
    ('Obligation', 'EXISTS (SELECT FROM "Appointment" p WHERE p."id" = "Obligation"."appointmentId")'),
    ('PaymentApplication', 'EXISTS (SELECT FROM "MoneyReceipt" p WHERE p."id" = "PaymentApplication"."receiptId")'),
    ('SolidarityAward', 'EXISTS (SELECT FROM "Obligation" p WHERE p."id" = "SolidarityAward"."obligationId")'),
    ('PaymentRefund', 'EXISTS (SELECT FROM "MoneyReceipt" p WHERE p."id" = "PaymentRefund"."receiptId")'),
    ('SettlementLine', 'EXISTS (SELECT FROM "Settlement" p WHERE p."id" = "SettlementLine"."settlementId")'),
    ('ReminderJob', 'EXISTS (SELECT FROM "Appointment" p WHERE p."id" = "ReminderJob"."appointmentId")'),
    ('ReminderDelivery', 'EXISTS (SELECT FROM "ReminderJob" p WHERE p."id" = "ReminderDelivery"."jobId")'),
    ('VideoMeeting', 'EXISTS (SELECT FROM "Appointment" p WHERE p."id" = "VideoMeeting"."appointmentId")'),
    ('PrivateAttachment', 'EXISTS (SELECT FROM "CareCase" p WHERE p.id = "caseId") OR EXISTS (SELECT FROM "Practice" p WHERE p.id = "practiceId") OR EXISTS (SELECT FROM "MoneyReceipt" p WHERE p.id = "receiptId")')
  ) AS entries(name, predicate) LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', scoped.name);
    EXECUTE format('CREATE POLICY center_scope ON %I USING (%s)', scoped.name, scoped.predicate);
  END LOOP;
END $$;

-- Memberships stay readable for global session resolution. Restrict the only
-- runtime write granted by migration 7 to the bound center.
ALTER TABLE "CenterMembership" ENABLE ROW LEVEL SECURITY;
CREATE POLICY membership_resolution ON "CenterMembership" FOR SELECT USING (true);
CREATE POLICY membership_provision ON "CenterMembership" FOR INSERT
  WITH CHECK ("centerId" = fbe_current_center());

-- Integrity is checked by the database even on administrative writes which
-- bypass RLS. Only these triggers can invoke the ownership resolver.
CREATE FUNCTION fbe_owner(resource text, resource_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE record_data jsonb;
BEGIN
  IF resource_id IS NULL THEN RETURN NULL; END IF;
  CASE resource
    WHEN 'Person' THEN SELECT to_jsonb(t) INTO record_data FROM "Person" t WHERE t."id" = resource_id;
      RETURN (record_data->>'centerId')::uuid;
    WHEN 'CareCase' THEN SELECT to_jsonb(t) INTO record_data FROM "CareCase" t WHERE t."id" = resource_id;
      RETURN (record_data->>'centerId')::uuid;
    WHEN 'ServiceDefinition' THEN SELECT to_jsonb(t) INTO record_data FROM "ServiceDefinition" t WHERE t."id" = resource_id;
      RETURN (record_data->>'centerId')::uuid;
    WHEN 'ConsentTemplate' THEN SELECT to_jsonb(t) INTO record_data FROM "ConsentTemplate" t WHERE t."id" = resource_id;
      RETURN (record_data->>'centerId')::uuid;
    WHEN 'Practice' THEN SELECT to_jsonb(t) INTO record_data FROM "Practice" t WHERE t."id" = resource_id;
      RETURN (record_data->>'centerId')::uuid;
    WHEN 'AccountInvitation' THEN SELECT to_jsonb(t) INTO record_data FROM "AccountInvitation" t WHERE t."id" = resource_id;
      RETURN (record_data->>'centerId')::uuid;
    WHEN 'MoneyReceipt' THEN SELECT to_jsonb(t) INTO record_data FROM "MoneyReceipt" t WHERE t."id" = resource_id;
      RETURN (record_data->>'centerId')::uuid;
    WHEN 'Settlement' THEN SELECT to_jsonb(t) INTO record_data FROM "Settlement" t WHERE t."id" = resource_id;
      RETURN (record_data->>'centerId')::uuid;
    WHEN 'ProfessionalAbsence' THEN SELECT to_jsonb(t) INTO record_data FROM "ProfessionalAbsence" t WHERE t."id" = resource_id;
      RETURN (record_data->>'centerId')::uuid;
    WHEN 'ServiceProfessional' THEN SELECT to_jsonb(t) INTO record_data FROM "ServiceProfessional" t WHERE t."id" = resource_id;
      RETURN fbe_owner('ServiceDefinition', (record_data->>'serviceId')::uuid);
    WHEN 'ServiceTariff' THEN SELECT to_jsonb(t) INTO record_data FROM "ServiceTariff" t WHERE t."id" = resource_id;
      RETURN fbe_owner('ServiceDefinition', (record_data->>'serviceId')::uuid);
    WHEN 'CaseAssignment' THEN SELECT to_jsonb(t) INTO record_data FROM "CaseAssignment" t WHERE t."id" = resource_id;
      RETURN fbe_owner('CareCase', (record_data->>'caseId')::uuid);
    WHEN 'Appointment' THEN SELECT to_jsonb(t) INTO record_data FROM "Appointment" t WHERE t."id" = resource_id;
      RETURN fbe_owner('CareCase', (record_data->>'caseId')::uuid);
    WHEN 'ConsentRecord' THEN SELECT to_jsonb(t) INTO record_data FROM "ConsentRecord" t WHERE t."id" = resource_id;
      RETURN fbe_owner('CareCase', (record_data->>'caseId')::uuid);
    WHEN 'Encounter' THEN SELECT to_jsonb(t) INTO record_data FROM "Encounter" t WHERE t."id" = resource_id;
      RETURN fbe_owner('CareCase', (record_data->>'caseId')::uuid);
    WHEN 'ClinicalNote' THEN SELECT to_jsonb(t) INTO record_data FROM "ClinicalNote" t WHERE t."id" = resource_id;
      RETURN fbe_owner('Encounter', (record_data->>'encounterId')::uuid);
    WHEN 'NoteReview' THEN SELECT to_jsonb(t) INTO record_data FROM "NoteReview" t WHERE t."id" = resource_id;
      RETURN fbe_owner('ClinicalNote', (record_data->>'noteId')::uuid);
    WHEN 'ClinicalAddendum' THEN SELECT to_jsonb(t) INTO record_data FROM "ClinicalAddendum" t WHERE t."id" = resource_id;
      RETURN fbe_owner('ClinicalNote', (record_data->>'noteId')::uuid);
    WHEN 'PracticeChange' THEN SELECT to_jsonb(t) INTO record_data FROM "PracticeChange" t WHERE t."id" = resource_id;
      RETURN fbe_owner('Practice', (record_data->>'practiceId')::uuid);
    WHEN 'PracticeActivity' THEN SELECT to_jsonb(t) INTO record_data FROM "PracticeActivity" t WHERE t."id" = resource_id;
      RETURN fbe_owner('Practice', (record_data->>'practiceId')::uuid);
    WHEN 'AttachmentShare' THEN SELECT to_jsonb(t) INTO record_data FROM "AttachmentShare" t WHERE t."attachmentId" = resource_id;
      RETURN fbe_owner('PrivateAttachment', (record_data->>'attachmentId')::uuid);
    WHEN 'InformationRequest' THEN SELECT to_jsonb(t) INTO record_data FROM "InformationRequest" t WHERE t."id" = resource_id;
      RETURN fbe_owner('CareCase', (record_data->>'caseId')::uuid);
    WHEN 'Obligation' THEN SELECT to_jsonb(t) INTO record_data FROM "Obligation" t WHERE t."id" = resource_id;
      RETURN fbe_owner('Appointment', (record_data->>'appointmentId')::uuid);
    WHEN 'PaymentApplication' THEN SELECT to_jsonb(t) INTO record_data FROM "PaymentApplication" t WHERE t."id" = resource_id;
      RETURN fbe_owner('MoneyReceipt', (record_data->>'receiptId')::uuid);
    WHEN 'SolidarityAward' THEN SELECT to_jsonb(t) INTO record_data FROM "SolidarityAward" t WHERE t."id" = resource_id;
      RETURN fbe_owner('Obligation', (record_data->>'obligationId')::uuid);
    WHEN 'PaymentRefund' THEN SELECT to_jsonb(t) INTO record_data FROM "PaymentRefund" t WHERE t."id" = resource_id;
      RETURN fbe_owner('MoneyReceipt', (record_data->>'receiptId')::uuid);
    WHEN 'SettlementLine' THEN SELECT to_jsonb(t) INTO record_data FROM "SettlementLine" t WHERE t."id" = resource_id;
      RETURN fbe_owner('Settlement', (record_data->>'settlementId')::uuid);
    WHEN 'ReminderJob' THEN SELECT to_jsonb(t) INTO record_data FROM "ReminderJob" t WHERE t."id" = resource_id;
      RETURN fbe_owner('Appointment', (record_data->>'appointmentId')::uuid);
    WHEN 'ReminderDelivery' THEN SELECT to_jsonb(t) INTO record_data FROM "ReminderDelivery" t WHERE t."jobId" = resource_id;
      RETURN fbe_owner('ReminderJob', (record_data->>'jobId')::uuid);
    WHEN 'VideoMeeting' THEN SELECT to_jsonb(t) INTO record_data FROM "VideoMeeting" t WHERE t."appointmentId" = resource_id;
      RETURN fbe_owner('Appointment', (record_data->>'appointmentId')::uuid);
    WHEN 'PrivateAttachment' THEN SELECT to_jsonb(t) INTO record_data FROM "PrivateAttachment" t WHERE t."id" = resource_id;
      RETURN COALESCE(fbe_owner('CareCase', (record_data->>'caseId')::uuid), fbe_owner('Practice', (record_data->>'practiceId')::uuid), fbe_owner('MoneyReceipt', (record_data->>'receiptId')::uuid));
    ELSE RAISE EXCEPTION 'Unsupported ownership relationship';
  END CASE;
END $$;
REVOKE ALL ON FUNCTION fbe_owner(text, uuid) FROM PUBLIC;

CREATE FUNCTION fbe_validate_center_links(row_data jsonb, old_data jsonb, inserting boolean, args text[]) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  owner_kind text := args[array_lower(args, 1)];
  owner_column text := args[array_lower(args, 1) + 1];
  owner_id uuid;
  old_owner uuid;
  target_id uuid;
  relation integer;
  attribute text;
  target text;
  same_center boolean;
BEGIN
  IF owner_kind = 'column' THEN
    owner_id := (row_data->>'centerId')::uuid;
    old_owner := (old_data->>'centerId')::uuid;
  ELSIF owner_kind = 'attachment' THEN
    owner_id := coalesce(fbe_owner('CareCase', (row_data->>'caseId')::uuid), fbe_owner('Practice', (row_data->>'practiceId')::uuid),
      fbe_owner('MoneyReceipt', (row_data->>'receiptId')::uuid));
    old_owner := coalesce(fbe_owner('CareCase', (old_data->>'caseId')::uuid),
      fbe_owner('Practice', (old_data->>'practiceId')::uuid), fbe_owner('MoneyReceipt', (old_data->>'receiptId')::uuid));
  ELSE
    owner_id := fbe_owner(owner_kind, (row_data->>owner_column)::uuid);
    old_owner := fbe_owner(owner_kind, (old_data->>owner_column)::uuid);
  END IF;

  IF owner_id IS NULL OR (old_data IS NOT NULL AND owner_id IS DISTINCT FROM old_owner) THEN
    RAISE EXCEPTION 'CENTER_OWNER_INVALID' USING ERRCODE = '23514';
  END IF;
  IF inserting AND NOT EXISTS (SELECT FROM "Center" WHERE id = owner_id AND status = 'ACTIVE') THEN
    RAISE EXCEPTION 'CENTER_NOT_ACTIVE' USING ERRCODE = '23514';
  END IF;

  FOR relation IN array_lower(args, 1) + 2..array_upper(args, 1) BY 2 LOOP
    attribute := args[relation];
    target := args[relation + 1];
    target_id := (row_data->>attribute)::uuid;
    CONTINUE WHEN target_id IS NULL;
    IF target = 'member' THEN
      SELECT EXISTS(SELECT FROM "CenterMembership" WHERE "centerId" = owner_id AND "accountId" = target_id) INTO same_center;
    ELSE
      same_center := fbe_owner(target, target_id) IS NOT DISTINCT FROM owner_id;
    END IF;
    IF NOT same_center THEN
      RAISE EXCEPTION 'CENTER_RELATION_INVALID' USING ERRCODE = '23514';
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION fbe_validate_center_links(jsonb, jsonb, boolean, text[]) FROM PUBLIC;

CREATE FUNCTION fbe_check_center_links() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM fbe_validate_center_links(to_jsonb(NEW),
    CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END, TG_OP = 'INSERT', TG_ARGV);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fbe_check_center_links() FROM PUBLIC;

-- Reuse the exact write checks on the migration snapshot. Reject preexisting
-- orphaned links without rewriting historical rows or firing legacy triggers.
DO $$
DECLARE
  scoped record;
  trigger_arguments text;
BEGIN
  FOR scoped IN SELECT * FROM (VALUES
    ('Person', ARRAY['column', '']),
    ('CareCase', ARRAY['column', '']),
    ('ServiceDefinition', ARRAY['column', '']),
    ('ConsentTemplate', ARRAY['column', '']),
    ('Practice', ARRAY['column', '', 'internId', 'member', 'supervisorId', 'member']),
    ('AccountInvitation', ARRAY['column', '', 'invitedByAccountId', 'member']),
    ('MoneyReceipt', ARRAY['column', '', 'obligationId', 'Obligation', 'declaredById', 'member', 'verifiedById', 'member']),
    ('Settlement', ARRAY['column', '', 'professionalId', 'member', 'preparedById', 'member', 'decidedById', 'member', 'executedById', 'member']),
    ('FinanceCommand', ARRAY['column', '', 'actorId', 'member']),
    ('AgendaRequest', ARRAY['column', '', 'actorId', 'member']),
    ('ProfessionalHours', ARRAY['column', '', 'professionalId', 'member']),
    ('ProfessionalAbsence', ARRAY['column', '', 'professionalId', 'member']),
    ('ReminderPreference', ARRAY['column', '', 'accountId', 'member']),
    ('CaseParticipant', ARRAY['column', '']),
    ('ServiceProfessional', ARRAY['ServiceDefinition', 'serviceId', 'professionalId', 'member']),
    ('ServiceTariff', ARRAY['ServiceDefinition', 'serviceId']),
    ('CaseAssignment', ARRAY['CareCase', 'caseId', 'accountId', 'member', 'practiceId', 'Practice']),
    ('Appointment', ARRAY['CareCase', 'caseId', 'professionalId', 'member', 'createdByAccountId', 'member', 'serviceId', 'ServiceDefinition', 'tariffId', 'ServiceTariff', 'previousId', 'Appointment']),
    ('ConsentRecord', ARRAY['CareCase', 'caseId', 'personId', 'Person', 'templateId', 'ConsentTemplate', 'recordedById', 'member', 'withdrawnById', 'member']),
    ('Encounter', ARRAY['CareCase', 'caseId', 'appointmentId', 'Appointment', 'professionalId', 'member']),
    ('ClinicalNote', ARRAY['Encounter', 'encounterId', 'assignmentId', 'CaseAssignment', 'practiceId', 'Practice', 'authorId', 'member', 'validatorId', 'member']),
    ('NoteReview', ARRAY['ClinicalNote', 'noteId', 'actorId', 'member']),
    ('ClinicalAddendum', ARRAY['ClinicalNote', 'noteId', 'authorId', 'member']),
    ('PracticeChange', ARRAY['Practice', 'practiceId', 'actorId', 'member', 'previousSupervisorId', 'member', 'supervisorId', 'member']),
    ('PracticeActivity', ARRAY['Practice', 'practiceId', 'previousId', 'PracticeActivity', 'reviewerId', 'member']),
    ('AttachmentShare', ARRAY['PrivateAttachment', 'attachmentId', 'personId', 'Person', 'sharedById', 'member']),
    ('InformationRequest', ARRAY['CareCase', 'caseId', 'requesterId', 'Person', 'handlerId', 'member', 'attachmentId', 'AttachmentShare']),
    ('Obligation', ARRAY['Appointment', 'appointmentId']),
    ('PaymentApplication', ARRAY['MoneyReceipt', 'receiptId', 'obligationId', 'Obligation', 'actorId', 'member']),
    ('SolidarityAward', ARRAY['Obligation', 'obligationId', 'proposedById', 'member', 'approvedById', 'member']),
    ('PaymentRefund', ARRAY['MoneyReceipt', 'receiptId', 'applicationId', 'PaymentApplication', 'preparedById', 'member', 'decidedById', 'member', 'executedById', 'member']),
    ('SettlementLine', ARRAY['Settlement', 'settlementId', 'applicationId', 'PaymentApplication', 'refundId', 'PaymentRefund']),
    ('ReminderJob', ARRAY['Appointment', 'appointmentId', 'accountId', 'member']),
    ('ReminderDelivery', ARRAY['ReminderJob', 'jobId']),
    ('VideoMeeting', ARRAY['Appointment', 'appointmentId', 'managedById', 'member', 'externalClosedById', 'member']),
    ('PrivateAttachment', ARRAY['attachment', '', 'consentId', 'ConsentRecord', 'createdById', 'member', 'previousId', 'PrivateAttachment'])
  ) AS entries(name, args) LOOP
    BEGIN
      EXECUTE format('SELECT fbe_validate_center_links(to_jsonb(t), NULL, false, $1) FROM %I t', scoped.name)
      USING scoped.args;
    EXCEPTION WHEN check_violation THEN
      RAISE EXCEPTION 'CENTER_MIGRATION_INCONSISTENT_ROWS % (%)', scoped.name, SQLERRM USING ERRCODE = '23514';
    END;
    SELECT string_agg(quote_literal(arg), ', ' ORDER BY position) INTO trigger_arguments
      FROM unnest(scoped.args) WITH ORDINALITY AS arguments(arg, position);
    EXECUTE format('CREATE TRIGGER center_links BEFORE INSERT OR UPDATE ON %I
      FOR EACH ROW EXECUTE FUNCTION fbe_check_center_links(%s)', scoped.name, trigger_arguments);
  END LOOP;
END $$;
CREATE FUNCTION fbe_revoke_center_membership(account_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE "CenterMembership" SET status = 'REVOKED', "revokedAt" = coalesce("revokedAt", clock_timestamp())
  WHERE "centerId" = fbe_current_center() AND "accountId" = account_id;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION fbe_revoke_center_membership(uuid) FROM PUBLIC;

-- Global occupancy is the only cross-center agenda operation. Its result
-- exposes neither the number of expired holds nor any booking attributes.
CREATE FUNCTION fbe_expire_professional_holds(professional_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT FROM "CenterMembership" WHERE "centerId" = fbe_current_center()
      AND "accountId" = professional_id AND status = 'ACTIVE') THEN
    UPDATE "Appointment" SET status = 'EXPIRED', version = version + 1, "updatedAt" = clock_timestamp()
    WHERE "professionalId" = professional_id AND status = 'HELD' AND "holdExpiresAt" <= clock_timestamp();
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION fbe_expire_professional_holds(uuid) FROM PUBLIC;

CREATE FUNCTION fbe_professional_occupied(professional_id uuid, starts_at timestamptz,
  occupied_until timestamptz, exclude_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM "CenterMembership" m WHERE m."centerId" = fbe_current_center()
      AND m."accountId" = professional_id AND m.status = 'ACTIVE'
  ) AND EXISTS (
    SELECT FROM "Appointment" a JOIN "CareCase" c ON c.id = a."caseId"
    WHERE a."professionalId" = professional_id AND a.status IN ('CONFIRMED', 'HELD')
      AND a."startsAt" < occupied_until AND a."occupiedUntil" > starts_at
      AND (a.id IS DISTINCT FROM exclude_id OR c."centerId" <> fbe_current_center())
  )
$$;
REVOKE ALL ON FUNCTION fbe_professional_occupied(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC;

-- The recovery archive covers all centers together. Callers hold the same
-- transaction lock (614023008) through the insert. Never expose another
-- center's file metadata or its total to the application role.
CREATE FUNCTION fbe_attachment_fits(file_bytes integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT fbe_current_center() IS NOT NULL AND file_bytes BETWEEN 1 AND 16384
    AND coalesce(sum(bytes), 0) + file_bytes <= 98304
  FROM public."PrivateAttachment"
$$;
REVOKE ALL ON FUNCTION fbe_attachment_fits(integer) FROM PUBLIC;

CREATE TABLE "GlobalIdentityEvent" (
  id bigserial PRIMARY KEY,
  "actorId" uuid NOT NULL,
  "targetId" uuid NOT NULL,
  action text NOT NULL,
  "occurredAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER global_identity_event_append_only BEFORE UPDATE OR DELETE ON "GlobalIdentityEvent"
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_event_mutation();

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fbe_runtime') THEN
    GRANT EXECUTE ON FUNCTION fbe_revoke_center_membership(uuid) TO fbe_runtime;
    GRANT EXECUTE ON FUNCTION fbe_expire_professional_holds(uuid) TO fbe_runtime;
    GRANT EXECUTE ON FUNCTION fbe_professional_occupied(uuid, timestamptz, timestamptz, uuid) TO fbe_runtime;
    GRANT EXECUTE ON FUNCTION fbe_attachment_fits(integer) TO fbe_runtime;
    REVOKE ALL ON "GlobalIdentityEvent" FROM fbe_runtime;
    GRANT INSERT ON "GlobalIdentityEvent" TO fbe_runtime;
    GRANT USAGE ON SEQUENCE "GlobalIdentityEvent_id_seq" TO fbe_runtime;
  END IF;
END $$;

COMMIT;
