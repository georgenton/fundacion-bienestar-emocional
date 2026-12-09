-- Synthetic records using the six pre-center migrations.
CREATE FUNCTION pg_temp.syn_id(label text) RETURNS uuid LANGUAGE sql IMMUTABLE
AS $$ SELECT md5('foundation-rehearsal:' || label)::uuid $$;

INSERT INTO "user" (id,name,email,"updatedAt","twoFactorEnabled")
SELECT key, 'Identidad ficticia ' || key, key || '@example.test', now(), key IN ('profesional','finanzas')
FROM unnest(ARRAY['profesional','paciente','finanzas','pasante','sin-vinculo']) key;

-- Two contact fichas share an email. Neither the original schema nor conversion
-- treats contact information as an identity link.
INSERT INTO "Person" (id,"displayName","contactEmail","updatedAt")
SELECT pg_temp.syn_id('persona-' || key), 'Ficha ficticia ' || key,
  CASE WHEN key IN ('paciente','sin-cuenta') THEN 'contacto-sintetico@example.test' ELSE key || '@example.test' END,
  now()
FROM unnest(ARRAY['profesional','paciente','finanzas','pasante','sin-cuenta']) key;

INSERT INTO "UserAccount" (id,"authUserId","personId",status,"mfaRequired","disabledAt","updatedAt")
SELECT pg_temp.syn_id(key), key, pg_temp.syn_id('persona-' || key),
  CASE WHEN key = 'pasante' THEN 'DISABLED'::"AccountStatus" ELSE 'ACTIVE'::"AccountStatus" END,
  key <> 'paciente', CASE WHEN key = 'pasante' THEN now() - interval '30 days' ELSE NULL END, now()
FROM unnest(ARRAY['profesional','paciente','finanzas','pasante']) key;

INSERT INTO "Role" (id,code,description,"isStaff")
SELECT pg_temp.syn_id('rol-' || code), code, 'Rol sintético ' || code, code <> 'PATIENT'
FROM unnest(ARRAY['PROFESSIONAL','PATIENT','FINANCE','INTERN']) code
ON CONFLICT (code) DO NOTHING;

INSERT INTO "AccountRole" ("accountId","roleId","startsAt","endsAt")
SELECT pg_temp.syn_id(actor), r.id, now() - interval '60 days',
  CASE WHEN actor = 'pasante' THEN now() - interval '30 days' ELSE NULL END
FROM (VALUES ('profesional','PROFESSIONAL'),('paciente','PATIENT'),('finanzas','FINANCE'),('pasante','INTERN')) AS actors(actor,code) JOIN "Role" r ON r.code = actors.code;

INSERT INTO "AccountInvitation" (id,"tokenDigest",email,"displayName","roleId","invitedByAccountId","expiresAt")
VALUES (pg_temp.syn_id('invitacion'), 'synthetic-unlinked-digest', 'invitacion@example.test', 'Invitación ficticia',
  (SELECT id FROM "Role" WHERE code = 'PATIENT'), pg_temp.syn_id('finanzas'), now() + interval '1 day');

INSERT INTO "ServiceDefinition" (id,name,modalities,"durationMinutes","marginMinutes","updatedAt")
VALUES (pg_temp.syn_id('servicio'), 'Servicio ficticio', ARRAY['ONLINE']::"AppointmentModality"[], 50, 10, now());
INSERT INTO "ServiceTariff" (id,"serviceId",currency,"amountMinor","startsAt")
VALUES (pg_temp.syn_id('tarifa'), pg_temp.syn_id('servicio'), 'USD', 2000, now() - interval '5 days');
INSERT INTO "ServiceProfessional" ("serviceId","professionalId")
VALUES (pg_temp.syn_id('servicio'), pg_temp.syn_id('profesional'));
INSERT INTO "ProfessionalHours" ("professionalId",weekday,"opensMinute","closesMinute")
VALUES (pg_temp.syn_id('profesional'), 1, 480, 1080);
INSERT INTO "ProfessionalAbsence" ("professionalId","startsAt","endsAt")
VALUES (pg_temp.syn_id('profesional'), now() + interval '5 days', now() + interval '6 days');

INSERT INTO "CareCase" (id,"referenceCode","serviceId",modality,"updatedAt")
VALUES (pg_temp.syn_id('caso'), 'SYN-MIGRATION', pg_temp.syn_id('servicio'), 'ONLINE', now()),
       (pg_temp.syn_id('caso-historico'), 'SYN-MIGRATION-UNCONFIGURED', NULL, NULL, now());
INSERT INTO "CaseParticipant" ("caseId","personId",kind,"portalAccess","startsAt")
VALUES (pg_temp.syn_id('caso'), pg_temp.syn_id('persona-paciente'), 'PATIENT', true, now() - interval '3 days');
INSERT INTO "CaseAssignment" (id,"caseId","accountId",function,"allowedActions","startsAt")
VALUES (pg_temp.syn_id('asignacion'), pg_temp.syn_id('caso'), pg_temp.syn_id('profesional'),
  'TREATING_PROFESSIONAL', ARRAY['CASE_OVERVIEW_READ','RECORD_READ'], now() - interval '3 days');

INSERT INTO "Appointment" (id,"caseId","professionalId","createdByAccountId","serviceId","tariffId","serviceName",
  modality,"startsAt","endsAt","occupiedUntil","durationMinutes","marginMinutes",currency,"amountMinor",status,attendance,"updatedAt")
SELECT pg_temp.syn_id(key), pg_temp.syn_id('caso'), pg_temp.syn_id('profesional'), pg_temp.syn_id('finanzas'),
  pg_temp.syn_id('servicio'), pg_temp.syn_id('tarifa'), 'Servicio ficticio', 'ONLINE',
  instant, instant + interval '50 minutes', instant + interval '60 minutes', 50, 10, 'USD', 2000,
  'CONFIRMED', attendance::"AttendanceStatus", now()
FROM (VALUES ('cita-anterior',date_trunc('minute',now()) - interval '1 day','ATTENDED'),
             ('cita-futura',date_trunc('minute',now()) + interval '2 hours','UNRECORDED')) appoint(key,instant,attendance);

INSERT INTO "AgendaRequest" ("actorId",key,fingerprint,result)
VALUES (pg_temp.syn_id('finanzas'), 'synthetic_request', 'synthetic_fingerprint',
        jsonb_build_object('id', pg_temp.syn_id('cita-anterior')));

INSERT INTO "ConsentTemplate" (id,purpose,version,body)
VALUES (pg_temp.syn_id('plantilla'), 'CARE', 9, 'Plantilla exclusivamente ficticia');
INSERT INTO "ConsentRecord" (id,"caseId","personId","templateId","recordedById",medium,scope,"acceptedAt")
VALUES (pg_temp.syn_id('consentimiento'),pg_temp.syn_id('caso'),pg_temp.syn_id('persona-paciente'),
  pg_temp.syn_id('plantilla'),pg_temp.syn_id('paciente'),'PATIENT_PORTAL','ATENCION_INDIVIDUAL',now() - interval '2 days');

INSERT INTO "Encounter" (id,"caseId","appointmentId","professionalId","occurredAt","completedAt",status)
SELECT pg_temp.syn_id('atencion'),"caseId",id,"professionalId","startsAt","endsAt",'COMPLETED'
FROM "Appointment" WHERE id = pg_temp.syn_id('cita-anterior');
INSERT INTO "ClinicalNote" (id,"encounterId","assignmentId","authorId","authorFunction","templateVersion",
  "occurredAt",narrative)
SELECT pg_temp.syn_id('nota'), id,pg_temp.syn_id('asignacion'),"professionalId",'TREATING_PROFESSIONAL',
  'SYN-V1',"occurredAt",'Nota exclusivamente ficticia'
FROM "Encounter" WHERE id = pg_temp.syn_id('atencion');
UPDATE "ClinicalNote" SET version = 2, status = 'VALIDATED',
  "validatorId" = pg_temp.syn_id('profesional'), "validatedAt" = now()
WHERE id = pg_temp.syn_id('nota');
INSERT INTO "NoteReview" ("noteId","actorId",transition,version)
VALUES (pg_temp.syn_id('nota'),pg_temp.syn_id('profesional'),'VALIDATED',2);
INSERT INTO "ClinicalAddendum" ("noteId","authorId",reason,narrative)
VALUES (pg_temp.syn_id('nota'),pg_temp.syn_id('profesional'),'Aclaración ficticia','Adenda exclusivamente ficticia');

INSERT INTO "Practice" (id,"internId","supervisorId",institution,"institutionalRef","startsAt","endsAt",state)
VALUES (pg_temp.syn_id('practica'),pg_temp.syn_id('pasante'),pg_temp.syn_id('profesional'),
  'Institución ficticia','SYN-PRACTICE',now() - interval '10 days',now() - interval '1 day','SUSPENDED');
INSERT INTO "PracticeActivity" ("practiceId",kind,day,minutes)
VALUES (pg_temp.syn_id('practica'),'TRAINING',current_date - 2,40);

INSERT INTO "Obligation" (id,"appointmentId","amountMinor",currency)
VALUES (pg_temp.syn_id('obligacion'),pg_temp.syn_id('cita-anterior'),2000,'USD');
INSERT INTO "MoneyReceipt" (id,"obligationId","payerId","declaredById","verifiedById",kind,"amountMinor",currency,reference,"verifiedAt")
VALUES (pg_temp.syn_id('recibo'),pg_temp.syn_id('obligacion'),pg_temp.syn_id('persona-paciente'),
 pg_temp.syn_id('paciente'),pg_temp.syn_id('finanzas'),'PAYMENT',1000,'USD','SYN-MIGRATION-PAYMENT',now()),
 (pg_temp.syn_id('donacion'),NULL,pg_temp.syn_id('persona-sin-cuenta'),pg_temp.syn_id('finanzas'),
  NULL,'DONATION',200,'USD','SYN-MIGRATION-DONATION',NULL);
INSERT INTO "PaymentApplication" (id,"receiptId","obligationId","actorId","amountMinor")
VALUES (pg_temp.syn_id('aplicacion'),pg_temp.syn_id('recibo'),pg_temp.syn_id('obligacion'),pg_temp.syn_id('finanzas'),1000);
INSERT INTO "PaymentRefund" (id,"receiptId","applicationId","preparedById","decidedById","executedById","amountMinor",reason,stage,"decidedAt","executedAt")
VALUES (pg_temp.syn_id('devolucion'),pg_temp.syn_id('recibo'),pg_temp.syn_id('aplicacion'),
  pg_temp.syn_id('finanzas'),pg_temp.syn_id('profesional'),pg_temp.syn_id('profesional'),300,'Devolución ficticia','SIMULATED',now(),now());
INSERT INTO "Settlement" (id,"professionalId","preparedById","ruleVersion","basisPoints","netMinor",currency)
VALUES (pg_temp.syn_id('liquidacion'),pg_temp.syn_id('profesional'),pg_temp.syn_id('finanzas'),'SYN-V1',5000,350,'USD');
INSERT INTO "SettlementLine" ("settlementId","applicationId","grossMinor","netMinor")
VALUES (pg_temp.syn_id('liquidacion'),pg_temp.syn_id('aplicacion'),1000,500);
INSERT INTO "SettlementLine" ("settlementId","refundId","grossMinor","netMinor")
VALUES (pg_temp.syn_id('liquidacion'),pg_temp.syn_id('devolucion'),-300,-150);
INSERT INTO "FinanceCommand" ("actorId",key,fingerprint,outcome)
VALUES (pg_temp.syn_id('paciente'),'synthetic_request','synthetic_fingerprint',pg_temp.syn_id('recibo'));

INSERT INTO "PrivateAttachment" (id,"caseId","receiptId","createdById",kind,title,"storageKey",sha256,bytes,"mediaType")
SELECT pg_temp.syn_id(key), parent_case, parent_receipt, pg_temp.syn_id('profesional'),
  kind::"AttachmentClass",'Archivo ficticio ' || key,pg_temp.syn_id(key || '-objeto'),
  encode(sha256(convert_to(content,'UTF8')),'hex'), octet_length(content),'text/plain'
FROM (VALUES
  ('archivo-clinico',pg_temp.syn_id('caso'),NULL::uuid,'CASE_DOCUMENT', E'Documento clínico ficticio.\n'),
  ('archivo-finanzas',NULL::uuid,pg_temp.syn_id('recibo'),'PAYMENT_EVIDENCE', E'Comprobante de pago ficticio.\n')
) files(key,parent_case,parent_receipt,kind,content);
INSERT INTO "AttachmentShare" ("personId","attachmentId","sharedById")
VALUES (pg_temp.syn_id('persona-paciente'),pg_temp.syn_id('archivo-clinico'),pg_temp.syn_id('profesional'));

INSERT INTO "ReminderPreference" ("accountId",enabled,"updatedAt") VALUES (pg_temp.syn_id('paciente'),true,now());
INSERT INTO "ReminderJob" ("appointmentId","accountId","appointmentVersion","startsAt","scheduledAt")
SELECT id,pg_temp.syn_id('paciente'),version,"startsAt",now() - interval '1 minute'
FROM "Appointment" WHERE id = pg_temp.syn_id('cita-futura');
INSERT INTO "VideoMeeting" ("appointmentId","appointmentVersion",provider,"encryptedLink","linkDigest","managedById")
VALUES (pg_temp.syn_id('cita-futura'),1,'GOOGLE_MEET','synthetic-placeholder','synthetic-placeholder-digest',pg_temp.syn_id('profesional'));

INSERT INTO "AuditEvent" ("actorAccountId",action,"resourceType","resourceId",decision,"reasonCode")
VALUES (pg_temp.syn_id('profesional'),'NOTE_VALIDATE','ClinicalNote',pg_temp.syn_id('nota')::text,'ALLOWED','SYNTHETIC_REHEARSAL'),
       (NULL,'CASE_OVERVIEW_READ','CareCase',NULL,'DENIED','SYNTHETIC_REHEARSAL');
