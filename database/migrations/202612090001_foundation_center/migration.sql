BEGIN;

-- A single-organization history has exactly one provenance. Reject inconsistent
-- records instead of inventing an owner or rewriting audit and ledger entries.
DO $$
DECLARE
  author_column record;
  missing_author boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM "Person" WHERE NOT synthetic)
    OR EXISTS (SELECT 1 FROM "CareCase" WHERE NOT synthetic) THEN
    RAISE EXCEPTION 'FOUNDATION_MIGRATION_NON_SYNTHETIC';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "Appointment" a JOIN "ServiceTariff" t ON t.id = a."tariffId"
    LEFT JOIN "Appointment" original ON original.id = a."previousId"
    WHERE t."serviceId" <> a."serviceId"
       OR original."caseId" <> a."caseId"
  ) OR EXISTS (
    SELECT 1 FROM "Encounter" e JOIN "Appointment" a ON a.id = e."appointmentId"
    WHERE e."caseId" <> a."caseId" OR e."professionalId" <> a."professionalId"
  ) OR EXISTS (
    SELECT 1 FROM "ClinicalNote" n JOIN "Encounter" e ON e.id = n."encounterId"
    JOIN "CaseAssignment" a ON a.id = n."assignmentId"
    WHERE e."caseId" <> a."caseId" OR n."authorId" <> a."accountId"
  ) OR EXISTS (
    SELECT 1 FROM "PrivateAttachment" f JOIN "ConsentRecord" c ON c.id = f."consentId"
    WHERE f."caseId" IS DISTINCT FROM c."caseId"
  ) OR EXISTS (
    SELECT 1 FROM "PaymentRefund" r JOIN "PaymentApplication" a ON a.id = r."applicationId"
    WHERE r."receiptId" <> a."receiptId"
  ) THEN
    RAISE EXCEPTION 'FOUNDATION_MIGRATION_INCONSISTENT_OWNER';
  END IF;

  -- These historical actor columns were UUIDs without declarative foreign keys.
  FOR author_column IN SELECT * FROM (VALUES
    ('MoneyReceipt', 'declaredById'), ('MoneyReceipt', 'verifiedById'),
    ('PaymentApplication', 'actorId'), ('SolidarityAward', 'proposedById'),
    ('SolidarityAward', 'approvedById'), ('PaymentRefund', 'preparedById'),
    ('PaymentRefund', 'decidedById'), ('PaymentRefund', 'executedById'),
    ('Settlement', 'preparedById'), ('Settlement', 'decidedById'), ('Settlement', 'executedById'),
    ('VideoMeeting', 'managedById'), ('VideoMeeting', 'externalClosedById')
  ) AS columns(table_name, column_name) LOOP
    EXECUTE format(
      'SELECT EXISTS (SELECT 1 FROM %I r LEFT JOIN "UserAccount" a ON a.id = r.%I WHERE r.%I IS NOT NULL AND a.id IS NULL)',
      author_column.table_name, author_column.column_name, author_column.column_name
    ) INTO missing_author;
    IF missing_author THEN
      RAISE EXCEPTION 'FOUNDATION_MIGRATION_MISSING_AUTHOR %.%', author_column.table_name, author_column.column_name;
    END IF;
  END LOOP;
END $$;

-- CreateEnum
CREATE TYPE "CenterKind" AS ENUM ('FOUNDATION', 'INDEPENDENT_CENTER', 'PRIVATE_PRACTICE');

-- CreateEnum
CREATE TYPE "CenterStatus" AS ENUM ('DISABLED', 'ACTIVE');

-- CreateEnum
CREATE TYPE "CenterMembershipStatus" AS ENUM ('ACTIVE', 'REVOKED');

-- DropForeignKey
ALTER TABLE "AccountInvitation" DROP CONSTRAINT "AccountInvitation_personId_fkey";

-- DropForeignKey
ALTER TABLE "CareCase" DROP CONSTRAINT "CareCase_serviceId_fkey";

-- DropForeignKey
ALTER TABLE "CaseParticipant" DROP CONSTRAINT "CaseParticipant_caseId_fkey";

-- DropForeignKey
ALTER TABLE "CaseParticipant" DROP CONSTRAINT "CaseParticipant_personId_fkey";

-- DropForeignKey
ALTER TABLE "MoneyReceipt" DROP CONSTRAINT "MoneyReceipt_payerId_fkey";

-- DropIndex
ALTER TABLE "CareCase" DROP CONSTRAINT "CareCase_referenceCode_key";

-- DropIndex
DROP INDEX "ConsentTemplate_purpose_version_key";

-- AlterTable
ALTER TABLE "Person" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "AccountInvitation" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "AccountRole" DROP CONSTRAINT "AccountRole_pkey",
ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb',
ADD CONSTRAINT "AccountRole_pkey" PRIMARY KEY ("centerId", "accountId", "roleId", "startsAt");

-- AlterTable
ALTER TABLE "CareCase" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "CaseParticipant" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "AuditEvent" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "ServiceDefinition" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "ProfessionalHours" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "ProfessionalAbsence" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "AgendaRequest" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "ConsentTemplate" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "Practice" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "MoneyReceipt" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "Settlement" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "FinanceCommand" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- AlterTable
ALTER TABLE "ReminderPreference" ADD COLUMN     "centerId" UUID NOT NULL DEFAULT '291b5cb7-32dc-48a1-8988-538059a1bccb';

-- CreateTable
CREATE TABLE "Center" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "CenterKind" NOT NULL,
    "status" "CenterStatus" NOT NULL DEFAULT 'DISABLED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Center_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CenterMembership" (
    "centerId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "status" "CenterMembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(6),

    CONSTRAINT "CenterMembership_pkey" PRIMARY KEY ("centerId","accountId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Center_slug_key" ON "Center"("slug");

-- CreateIndex
CREATE INDEX "CenterMembership_accountId_idx" ON "CenterMembership"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "CenterMembership_centerId_personId_key" ON "CenterMembership"("centerId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "Person_centerId_id_key" ON "Person"("centerId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CareCase_centerId_id_key" ON "CareCase"("centerId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CareCase_centerId_referenceCode_key" ON "CareCase"("centerId", "referenceCode");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceDefinition_centerId_id_key" ON "ServiceDefinition"("centerId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ConsentTemplate_centerId_purpose_version_key" ON "ConsentTemplate"("centerId", "purpose", "version");

-- The DEFAULTs above assign the existing rows without firing legacy UPDATE
-- triggers. Identities remain global. Role dates and legacy person links survive.
INSERT INTO "Center" ("id", "slug", "name", "kind", "status")
VALUES ('291b5cb7-32dc-48a1-8988-538059a1bccb', 'fundacion', 'Fundación para el Bienestar Emocional', 'FOUNDATION', 'ACTIVE');

INSERT INTO "CenterMembership" ("centerId", "accountId", "personId", "createdAt")
SELECT '291b5cb7-32dc-48a1-8988-538059a1bccb', "id", "personId", "createdAt" FROM "UserAccount";

-- AddForeignKey
ALTER TABLE "CenterMembership" ADD CONSTRAINT "CenterMembership_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CenterMembership" ADD CONSTRAINT "CenterMembership_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "UserAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CenterMembership" ADD CONSTRAINT "CenterMembership_centerId_personId_fkey" FOREIGN KEY ("centerId", "personId") REFERENCES "Person"("centerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Person" ADD CONSTRAINT "Person_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountInvitation" ADD CONSTRAINT "AccountInvitation_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountInvitation" ADD CONSTRAINT "AccountInvitation_centerId_personId_fkey" FOREIGN KEY ("centerId", "personId") REFERENCES "Person"("centerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountRole" ADD CONSTRAINT "AccountRole_centerId_accountId_fkey" FOREIGN KEY ("centerId", "accountId") REFERENCES "CenterMembership"("centerId", "accountId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CareCase" ADD CONSTRAINT "CareCase_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CareCase" ADD CONSTRAINT "CareCase_centerId_serviceId_fkey" FOREIGN KEY ("centerId", "serviceId") REFERENCES "ServiceDefinition"("centerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaseParticipant" ADD CONSTRAINT "CaseParticipant_centerId_caseId_fkey" FOREIGN KEY ("centerId", "caseId") REFERENCES "CareCase"("centerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaseParticipant" ADD CONSTRAINT "CaseParticipant_centerId_personId_fkey" FOREIGN KEY ("centerId", "personId") REFERENCES "Person"("centerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceDefinition" ADD CONSTRAINT "ServiceDefinition_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfessionalHours" ADD CONSTRAINT "ProfessionalHours_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfessionalAbsence" ADD CONSTRAINT "ProfessionalAbsence_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgendaRequest" ADD CONSTRAINT "AgendaRequest_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentTemplate" ADD CONSTRAINT "ConsentTemplate_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Practice" ADD CONSTRAINT "Practice_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MoneyReceipt" ADD CONSTRAINT "MoneyReceipt_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MoneyReceipt" ADD CONSTRAINT "MoneyReceipt_centerId_payerId_fkey" FOREIGN KEY ("centerId", "payerId") REFERENCES "Person"("centerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceCommand" ADD CONSTRAINT "FinanceCommand_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderPreference" ADD CONSTRAINT "ReminderPreference_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Until every domain is tenant-scoped, keep the opening gate in PostgreSQL too.
ALTER TABLE "Center" ADD CONSTRAINT "Center_foundation_transition_check" CHECK (
  (("id" = '291b5cb7-32dc-48a1-8988-538059a1bccb') = ("slug" = 'fundacion'))
  AND ("status" <> 'ACTIVE' OR ("id" = '291b5cb7-32dc-48a1-8988-538059a1bccb' AND "kind" = 'FOUNDATION'))
);
ALTER TABLE "CenterMembership" ADD CONSTRAINT "CenterMembership_revocation_check"
  CHECK (("status" = 'REVOKED') = ("revokedAt" IS NOT NULL));

DO $$
DECLARE
  domain_table text;
BEGIN
  FOREACH domain_table IN ARRAY ARRAY[
    'Person', 'CareCase', 'ServiceDefinition', 'ConsentTemplate', 'Practice',
    'AccountInvitation', 'AuditEvent', 'MoneyReceipt', 'Settlement', 'FinanceCommand',
    'AgendaRequest', 'ProfessionalHours', 'ProfessionalAbsence', 'ReminderPreference'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK ("centerId" = %L::uuid)',
      domain_table, domain_table || '_foundation_transition_check', '291b5cb7-32dc-48a1-8988-538059a1bccb');
  END LOOP;
END $$;

-- Existing invite and seed writers create the identity and grants in one
-- transaction. This bridge provisions the Foundation membership before grants.
CREATE FUNCTION foundation_membership_from_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."personId" IS DISTINCT FROM OLD."personId" THEN
      RAISE EXCEPTION 'FOUNDATION_LEGACY_PERSON_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
  ELSE
    INSERT INTO "CenterMembership" ("centerId", "accountId", "personId", "createdAt")
    VALUES ('291b5cb7-32dc-48a1-8988-538059a1bccb', NEW."id", NEW."personId", NEW."createdAt");
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER foundation_membership_from_account
AFTER INSERT OR UPDATE OF "personId" ON "UserAccount"
FOR EACH ROW EXECUTE FUNCTION foundation_membership_from_account();

-- Keep the historical and canonical links aligned during the bridge.
CREATE FUNCTION check_foundation_membership_person() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."centerId" = '291b5cb7-32dc-48a1-8988-538059a1bccb' AND NOT EXISTS (
    SELECT 1 FROM "UserAccount" WHERE "id" = NEW."accountId" AND "personId" = NEW."personId"
  ) THEN
    RAISE EXCEPTION 'FOUNDATION_MEMBERSHIP_PERSON_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER check_foundation_membership_person
BEFORE INSERT OR UPDATE OF "centerId", "accountId", "personId" ON "CenterMembership"
FOR EACH ROW EXECUTE FUNCTION check_foundation_membership_person();

-- Staging grants broad default table privileges. The application reads the
-- center and its memberships. Only the account bridge inserts a membership,
-- with the database defaults for its status and revocation date.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fbe_runtime') THEN
    REVOKE ALL ON "Center", "CenterMembership" FROM fbe_runtime;
    GRANT SELECT ON "Center", "CenterMembership" TO fbe_runtime;
    GRANT INSERT ("centerId", "accountId", "personId", "createdAt") ON "CenterMembership" TO fbe_runtime;
  END IF;
END $$;

COMMIT;
