BEGIN;
CREATE TABLE "BookingReview" (
  "centerId" uuid NOT NULL,
  "inquiryId" uuid NOT NULL,
  "reviewerId" uuid NOT NULL,
  "reviewedAt" timestamptz(3) NOT NULL,
  "applicantId" uuid,
  "patientId" uuid,
  "payerId" uuid,
  "caseId" uuid,
  "appointmentId" uuid UNIQUE REFERENCES "Appointment"(id) ON DELETE RESTRICT,
  "acceptedQuote" text,
  "acceptedAt" timestamptz(3),
  PRIMARY KEY ("centerId","inquiryId"),
  FOREIGN KEY ("centerId","inquiryId") REFERENCES "BookingInquiry"("centerId","requestId") ON DELETE RESTRICT,
  FOREIGN KEY ("centerId","reviewerId") REFERENCES "CenterMembership"("centerId","accountId") ON DELETE RESTRICT,
  FOREIGN KEY ("centerId","applicantId") REFERENCES "Person"("centerId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("centerId","patientId") REFERENCES "Person"("centerId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("centerId","payerId") REFERENCES "Person"("centerId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("centerId","caseId") REFERENCES "CareCase"("centerId",id) ON DELETE RESTRICT,
  CHECK (num_nonnulls("caseId","applicantId","patientId","payerId") IN (0,4)),
  CHECK (num_nonnulls("appointmentId","acceptedQuote","acceptedAt") IN (0,3)),
  CHECK ("appointmentId" IS NULL OR "caseId" IS NOT NULL)
);
ALTER TABLE "BookingReview" ENABLE ROW LEVEL SECURITY;
CREATE POLICY center_scope ON "BookingReview" USING ("centerId" = fbe_current_center())
  WITH CHECK ("centerId" = fbe_current_center() AND ("appointmentId" IS NULL OR EXISTS (
    SELECT FROM "Appointment" a WHERE a.id = "BookingReview"."appointmentId" AND a."caseId" = "BookingReview"."caseId"
  )));
ALTER TABLE "MoneyReceipt" ADD COLUMN "rejectedAt" timestamptz(3),
  ADD CONSTRAINT "one_decision" CHECK ("rejectedAt" IS NULL OR "verifiedAt" IS NULL);
CREATE TABLE "TrialPayment" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "obligationId" uuid NOT NULL REFERENCES "Obligation"(id) ON DELETE RESTRICT,
  "amountMinor" integer NOT NULL CHECK ("amountMinor" > 0),
  state text NOT NULL DEFAULT 'UNKNOWN' CHECK (state IN ('UNKNOWN','DECLINED','APPROVED')),
  "receiptId" uuid UNIQUE REFERENCES "MoneyReceipt"(id) ON DELETE RESTRICT,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((state = 'APPROVED') = ("receiptId" IS NOT NULL))
);
CREATE INDEX "TrialPayment_obligationId_idx" ON "TrialPayment" ("obligationId");
CREATE UNIQUE INDEX one_unknown_attempt ON "TrialPayment" ("obligationId") WHERE state = 'UNKNOWN';
ALTER TABLE "TrialPayment" ENABLE ROW LEVEL SECURITY;
CREATE POLICY center_scope ON "TrialPayment" USING (EXISTS (
  SELECT FROM "Obligation" o WHERE o.id = "TrialPayment"."obligationId"
)) WITH CHECK (EXISTS (
  SELECT FROM "Obligation" o WHERE o.id = "TrialPayment"."obligationId"
) AND ("receiptId" IS NULL OR EXISTS (
  SELECT FROM "MoneyReceipt" r WHERE r.id = "TrialPayment"."receiptId" AND r."obligationId" = "TrialPayment"."obligationId"
)));
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fbe_runtime') THEN
    REVOKE ALL ON "BookingReview", "TrialPayment" FROM fbe_runtime;
    GRANT UPDATE ("rejectedAt") ON "MoneyReceipt" TO fbe_runtime;
    GRANT SELECT, INSERT ON "BookingReview", "TrialPayment" TO fbe_runtime;
    GRANT UPDATE ("appointmentId","acceptedQuote","acceptedAt") ON "BookingReview" TO fbe_runtime;
    GRANT UPDATE (state,"receiptId") ON "TrialPayment" TO fbe_runtime;
  END IF;
END $$;
COMMIT;
