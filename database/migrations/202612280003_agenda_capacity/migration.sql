BEGIN;
ALTER TABLE "CenterCatalog" ADD COLUMN "schedule" jsonb, ADD COLUMN "scheduleVersion" integer NOT NULL DEFAULT 0;
ALTER TABLE "Appointment" ADD COLUMN "room" text, ADD COLUMN "roomCenterId" uuid;
ALTER TABLE "Appointment" ADD CONSTRAINT appointment_room_in_center
  FOREIGN KEY ("roomCenterId","caseId") REFERENCES "CareCase" ("centerId",id);
ALTER TABLE "Appointment" ADD CONSTRAINT appointment_room_pair CHECK (("room" IS NULL) = ("roomCenterId" IS NULL));
ALTER TABLE "Appointment" ADD CONSTRAINT appointment_room_key_format
  CHECK ("room" IS NULL OR (modality = 'IN_PERSON' AND length(room) BETWEEN 1 AND 24 AND room ~ '^[A-Z0-9][A-Z0-9 -]*$'));
ALTER TABLE "Appointment" ADD CONSTRAINT appointment_room_occupied
  EXCLUDE USING gist ("roomCenterId" WITH =, "room" WITH =, tstzrange("startsAt","occupiedUntil",'[)') WITH &&)
  WHERE (room IS NOT NULL AND status IN ('CONFIRMED','HELD'));
CREATE INDEX "Appointment_serviceId_startsAt_idx" ON "Appointment" ("serviceId","startsAt");
COMMIT;
