import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = resolve(import.meta.dirname, "../..");
const migrations = join(root, "database/migrations");
const upgradeName = "202612090001_foundation_center";
const isolationName = "202612110001_center_isolation";
const setupName = "202612110002_center_setup";
const copilotName = "202612110003_center_copilot";
const upgradeDatabase = "fbe_foundation_upgrade";
const returnDatabase = "fbe_foundation_return";
const container = `fbe-foundation-rehearsal-${randomUUID()}`;
const user = "fbe_foundation";
const password = randomBytes(24).toString("hex");
const runtimePassword = randomBytes(24).toString("hex");
const authKey = randomBytes(32).toString("hex");
const center = "291b5cb7-32dc-48a1-8988-538059a1bccb";
const hash = data => createHash("sha256").update(data).digest("hex");
const temp = await mkdtemp(join(tmpdir(), "fbe-foundation-"));
const trial = process.argv.includes("--trial");
const preview = process.argv.includes("--preview");
let phase = "select-local-docker-context";
let started = false;
let dockerPrefix = [];
let runtimeEnv;

function execute(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, timeout: 120_000, maxBuffer: 8_000_000, ...options });
  if (result.error) throw result.error;
  return result;
}

function output(result) {
  if (result.status !== 0) throw new Error(result.stderr.toString().trim() || "Command failed");
  return result.stdout;
}

async function interactiveTrial(env) {
  const child = spawn(process.execPath, ["scripts/verify-center-trial.mjs"], { cwd: root, env, stdio: "inherit" });
  const stop = () => child.kill("SIGTERM");
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", code => code === 0 ? resolve() : reject(new Error("El ensayo interactivo terminó antes de tiempo")));
    });
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

const docker = (args, options) => execute("docker", [...dockerPrefix, ...args], options);
const runDocker = (args, options) => output(docker(args, options));
const pg = (database, args, input) => runDocker([
  "exec", "-i", container, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", user, "-d", database, ...args,
], { input }).toString().trim();
const sql = (database, command) => pg(database, ["-c", command]);
const migrate = (config, db) => execute("pnpm", ["exec", "prisma", "migrate", "deploy", "--config", config], {
  env: { ...runtimeEnv, DATABASE_URL: databaseUrl(db) },
});

function databaseUrl(db) {
  const url = new URL(runtimeEnv.DATABASE_URL);
  url.pathname = `/${db}`;
  return url.toString();
}

function snapshot(database, compareCenters = false, normalizeSetup = false, exact = false, normalizeCatalog = false, normalizeSchedule = false, normalizeInquiries = false, normalizeCheckout = false, normalizeNotes = false, normalizeRights = false, normalizePublic = false) {
  // At schema 8 the trial flag and global identity audit are already part of
  // the baseline. Only columns and tables introduced in 9 may be omitted.
  const base = exact || normalizeSetup ? "to_jsonb(t)" : compareCenters ? "to_jsonb(t) - 'trialOnly'" : "to_jsonb(t) - 'centerId'";
  const invitationRow = normalizeSetup
    ? `${base} - ARRAY['revokedAt','acceptedById','requestKey','fingerprint']` : base;
  const excluded = ["_prisma_migrations", "CenterCopilot"];
  if (normalizeNotes) excluded.push("NoteTemplate");
  if (normalizePublic || normalizeRights) excluded.push("RightsChallenge", "RightsThrottle");
  if (normalizeRights) excluded.push("RightsIntake", "RightsOperation");
  if (normalizeCheckout) excluded.push("BookingReview", "TrialPayment");
  if (normalizeInquiries) excluded.push("BookingInquiry");
  if (normalizeCatalog) excluded.push("CenterCatalog");
  if (!exact) excluded.push("CenterSetup", "CenterProvisioner");
  if (!exact && !normalizeSetup) excluded.push("GlobalIdentityEvent");
  if (!compareCenters) excluded.push("Center", "CenterMembership");
  return pg(database, [], `
    SELECT format($check$
      SELECT jsonb_build_object('table', %L, 'rows', count(*), 'sha256',
        encode(sha256(convert_to(COALESCE(string_agg(row_data::text, chr(10) ORDER BY row_data::text), ''), 'UTF8')), 'hex'))
      FROM (SELECT %s AS row_data FROM public.%I t) rows;
    $check$, tablename, CASE
        WHEN ${normalizeNotes} AND tablename = 'ClinicalNote' THEN 'to_jsonb(t) - ARRAY[''templateId'',''answers'']'
        WHEN ${normalizeCheckout} AND tablename = 'MoneyReceipt' THEN 'to_jsonb(t) - ''rejectedAt'''
        WHEN ${normalizeInquiries} AND tablename = 'Person' THEN 'to_jsonb(t) - ARRAY[''administrativeVersion'', ''documentKey'']'
        WHEN ${normalizeSchedule} AND tablename = 'CenterCatalog' THEN 'to_jsonb(t) - ARRAY[''schedule'', ''scheduleVersion'']'
        WHEN ${normalizeSchedule} AND tablename = 'Appointment' THEN 'to_jsonb(t) - ARRAY[''room'',''roomCenterId'']'
        WHEN ${normalizeCatalog} AND tablename = 'ServiceDefinition' THEN 'to_jsonb(t) - ARRAY[''published'', ''publicDescription'', ''creationKey'', ''quotaPeriod'', ''quotaCount'']'
        WHEN ${normalizeCatalog} AND tablename = 'ServiceProfessional' THEN 'to_jsonb(t) - ''priceMinor'''
        WHEN tablename = 'AccountInvitation' THEN '${invitationRow.replaceAll("'", "''")}'
      ELSE '${base.replaceAll("'", "''")}' END, tablename)
    FROM pg_tables WHERE schemaname = 'public'
      AND tablename NOT IN (${excluded.map(name => `'${name}'`).join(", ")})
    ORDER BY tablename
    \\gexec
  `).split("\n").map(line => JSON.parse(line));
}

function appliedMigrations(database) {
  return sql(database, `SELECT migration_name || ':' || checksum FROM "_prisma_migrations"
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`).split("\n");
}

function fileManifest(database) {
  return JSON.parse(sql(database, `SELECT json_agg(json_build_object(
    'key', "storageKey", 'sha256', sha256, 'bytes', bytes
  ) ORDER BY "storageKey") FROM "PrivateAttachment"`));
}

async function verifyFiles(directory, manifest) {
  assert.deepEqual((await readdir(directory)).sort(), manifest.map(file => file.key).sort());
  for (const file of manifest) {
    assert.match(file.key, /^[a-f0-9-]{36}$/);
    const bytes = await readFile(join(directory, file.key));
    assert.equal(bytes.length, file.bytes);
    assert.equal(hash(bytes), file.sha256);
  }
}

function readLedger(database) {
  const read = `
    import { prisma } from "@fbe/database";
    import { balance } from "./apps/api/dist/economy/ledger.js";
    try {
      const item = await prisma.obligation.findFirstOrThrow();
      console.log(JSON.stringify(await balance(prisma, item.id)));
    } finally { await prisma.$disconnect(); }
  `;
  return JSON.parse(output(execute(process.execPath, ["--input-type=module", "--eval", read],
    { env: { ...runtimeEnv, DATABASE_URL: databaseUrl(database) } })));
}

function verifyCenterPrivileges(database = upgradeDatabase) {
  // The fixture has one unlinked identity and one unlinked person. Exercise
  // the same account + role writes as activation, then discard the entire test.
  const linked = pg(database, [], `
    BEGIN;
    UPDATE "CenterMembership" SET status = 'REVOKED', "revokedAt" = now()
      WHERE "accountId" = (SELECT id FROM "UserAccount" WHERE "authUserId" = 'pasante');
    SET LOCAL ROLE fbe_runtime;
    INSERT INTO "UserAccount" ("authUserId", "personId", status)
      SELECT 'sin-vinculo', p.id, 'ACTIVE' FROM "Person" p
      WHERE NOT EXISTS (SELECT FROM "UserAccount" a WHERE a."personId" = p.id);
    INSERT INTO "AccountRole" ("accountId", "roleId")
      SELECT a.id, r.id FROM "UserAccount" a CROSS JOIN "Role" r
      WHERE a."authUserId" = 'sin-vinculo' AND r.code = 'PATIENT';
    SELECT count(*) FROM "UserAccount" a
      JOIN "CenterMembership" m ON m."accountId" = a.id AND m."personId" = a."personId"
      JOIN "Center" c ON c.id = m."centerId"
      JOIN "AccountRole" r ON r."accountId" = a.id AND r."centerId" = c.id
      WHERE a."authUserId" = 'sin-vinculo' AND c.id = '${center}'
        AND c.status = 'ACTIVE' AND m.status = 'ACTIVE' AND m."revokedAt" IS NULL;
    DO $acl$
    DECLARE command text;
    BEGIN
      FOREACH command IN ARRAY ARRAY[
        $sql$INSERT INTO "Center" (slug, name, kind) VALUES ('test', 'Ensayo', 'PRIVATE_PRACTICE')$sql$,
        $sql$UPDATE "Center" SET status = 'DISABLED'$sql$,
        $sql$DELETE FROM "Center" WHERE false$sql$,
        $sql$UPDATE "CenterMembership" SET status = 'REVOKED', "revokedAt" = now() WHERE status = 'ACTIVE'$sql$,
        $sql$UPDATE "CenterMembership" SET status = 'ACTIVE', "revokedAt" = NULL WHERE status = 'REVOKED'$sql$,
        $sql$DELETE FROM "CenterMembership"$sql$,
        $sql$INSERT INTO "CenterMembership" (status, "revokedAt") SELECT 'ACTIVE', NULL WHERE false$sql$
      ] LOOP
        BEGIN
          EXECUTE command;
          RAISE EXCEPTION 'Unexpected runtime permission: %', command;
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;
      END LOOP;
    END $acl$;
    ROLLBACK;
  `);
  assert.equal(linked, "1");
}

try {
  assert(!preview || (trial && process.stdin.isTTY && process.env.CI !== "true" && process.env.GITHUB_ACTIONS !== "true"),
    "La vista interactiva requiere --trial y una terminal local");
  const context = output(execute("docker", ["context", "show"])).toString().trim();
  dockerPrefix = ["--context", context];
  const endpoint = runDocker(["context", "inspect", context, "--format", "{{.Endpoints.docker.Host}}"]).toString().trim();
  assert(endpoint.startsWith("unix://"), "The rehearsal requires a local Unix Docker socket");
  phase = "start-disposable-postgresql";
  runDocker(["run", "-d", "--name", container, "--network", "bridge", "-p", "127.0.0.1::5432",
    "-e", "POSTGRES_PASSWORD", "-e", `POSTGRES_USER=${user}`, "-e", `POSTGRES_DB=${upgradeDatabase}`, "postgres:18.7-bookworm"],
  { env: { ...process.env, POSTGRES_PASSWORD: password } });
  started = true;
  const binding = runDocker(["port", container, "5432/tcp"]).toString().trim();
  const [,port] = /^127\.0\.0\.1:(\d+)$/.exec(binding) ?? [];
  assert(port, "The disposable PostgreSQL port is not bound to loopback");
  const readinessDeadline = Date.now() + 30_000;
  while (docker(["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", user, "-d", upgradeDatabase]).status !== 0) {
    assert(Date.now() < readinessDeadline, "Disposable PostgreSQL did not become ready");
    await delay(300);
  }
  runtimeEnv = {
    ...process.env, APP_ENV: "test", APP_NAME: "FBE Foundation Migration Rehearsal", SYNTHETIC_DATA_ONLY: "true",
    WEB_ORIGIN: "http://localhost:3000", BETTER_AUTH_URL: "http://localhost:3001", BETTER_AUTH_SECRET: authKey,
    ALLOW_SYNTHETIC_SEED: "false", DATABASE_URL: `postgresql://${user}:${password}@127.0.0.1:${port}/${upgradeDatabase}?schema=public`,
  };

  phase = "prepare-six-migration-schema";
  // Reproduce the staging defaults before the owner creates any application tables.
  pg(upgradeDatabase, [], `
    CREATE ROLE fbe_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${runtimePassword}';
    GRANT USAGE ON SCHEMA public TO fbe_runtime;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO fbe_runtime;
  `);
  const legacyDirectory = join(temp, "legacy");
  await mkdir(legacyDirectory);
  const legacy = (await readdir(migrations)).filter(name => /^\d/.test(name) && name < upgradeName).sort();
  assert.equal(legacy.length, 6);
  for (const name of [...legacy, "migration_lock.toml"]) {
    await cp(join(migrations, name), join(legacyDirectory, name), { recursive: true });
  }
  const legacyConfig = join(temp, "prisma.config.mjs");
  const selectMigrations = (directory, configPath = legacyConfig) => writeFile(configPath,
    `export default {schema:${JSON.stringify(join(root, "database/schema.prisma"))},
    migrations:{path:${JSON.stringify(directory)}}, datasource:{url:process.env.DATABASE_URL}};`);
  await selectMigrations(legacyDirectory);
  output(migrate(legacyConfig, upgradeDatabase));
  pg(upgradeDatabase, [], await readFile(join(root, "scripts/fixtures/foundation-legacy.sql")));
  const before = snapshot(upgradeDatabase);
  const legacyLedger = readLedger(upgradeDatabase);
  assert.deepEqual(legacyLedger, { amountMinor: 2000, currency: "USD", solidarityMinor: 0, appliedMinor: 700, dueMinor: 1300 });
  const previousHistory = appliedMigrations(upgradeDatabase);
  assert.deepEqual(previousHistory.map(line => line.split(":")[0]), legacy);
  const manifest = fileManifest(upgradeDatabase);
  const attachments = join(temp, "attachments");
  const archivedFiles = join(temp, "archived-attachments");
  const returnedFiles = join(temp, "returned-attachments");
  await mkdir(attachments, { mode: 0o700 });
  for (const content of ["Documento clínico ficticio.\n", "Comprobante de pago ficticio.\n"]) {
    const file = manifest.find(entry => entry.sha256 === hash(content));
    assert(file);
    await writeFile(join(attachments, file.key), content, { mode: 0o600 });
  }
  assert.equal(manifest.length, 2);
  await verifyFiles(attachments, manifest);

  phase = "capture-pre-upgrade-database-and-attachments";
  const captureStarted = performance.now();
  const archive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  await cp(attachments, archivedFiles, { recursive: true });
  const captureMs = Math.round(performance.now() - captureStarted);

  phase = "upgrade-and-reconcile";
  const foundationDirectory = join(temp, "foundation");
  await cp(legacyDirectory, foundationDirectory, { recursive: true });
  await cp(join(migrations, upgradeName), join(foundationDirectory, upgradeName), { recursive: true });
  await selectMigrations(foundationDirectory);
  const upgradeStarted = performance.now();
  output(migrate(legacyConfig, upgradeDatabase));
  const upgradeMs = Math.round(performance.now() - upgradeStarted);
  const applied = appliedMigrations(upgradeDatabase);
  assert.deepEqual(applied.slice(0, -1), previousHistory);
  assert.equal(applied.at(-1).split(":")[0], upgradeName);
  assert.deepEqual(snapshot(upgradeDatabase), before);
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  await verifyFiles(attachments, fileManifest(upgradeDatabase));
  assert.deepEqual(fileManifest(upgradeDatabase), manifest);
  const ownership = JSON.parse(sql(upgradeDatabase, `
    SELECT json_build_object(
      'centers', (SELECT count(*) FROM "Center" WHERE id = '${center}' AND status = 'ACTIVE'),
      'memberships', (SELECT count(*) FROM "CenterMembership"),
      'mappings', (SELECT count(*) FROM "CenterMembership" m JOIN "UserAccount" a
        ON a.id = m."accountId" AND a."personId" = m."personId" AND a."createdAt" = m."createdAt"
        WHERE m."centerId" = '${center}' AND m.status = 'ACTIVE'),
      'roles', (SELECT count(*) FROM "AccountRole" WHERE "centerId" = '${center}'),
      'unlinkedGlobalIdentities', (SELECT count(*) FROM "user" u WHERE NOT EXISTS
        (SELECT 1 FROM "UserAccount" a WHERE a."authUserId" = u.id)),
      'unvalidatedForeignKeys', (SELECT count(*) FROM pg_constraint WHERE contype = 'f' AND NOT convalidated)
    )
  `));
  assert.deepEqual(ownership, { centers: 1, memberships: 4, mappings: 4, roles: 4,
    unlinkedGlobalIdentities: 1, unvalidatedForeignKeys: 0 });
  output(migrate(legacyConfig, upgradeDatabase));
  assert.deepEqual(appliedMigrations(upgradeDatabase), applied);

  phase = "check-runtime-center-privileges-and-account-bridge";
  verifyCenterPrivileges();

  phase = "capture-and-upgrade-foundation-to-isolation";
  const beforeIsolation = snapshot(upgradeDatabase, true);
  const foundationArchive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  const isolationDirectory = join(temp, "isolation");
  await cp(foundationDirectory, isolationDirectory, { recursive: true });
  await cp(join(migrations, isolationName), join(isolationDirectory, isolationName), { recursive: true });
  const isolationConfig = join(temp, "isolation.config.mjs");
  await selectMigrations(isolationDirectory, isolationConfig);
  const config = join(root, "prisma.config.ts");
  output(migrate(isolationConfig, upgradeDatabase));
  const isolated = appliedMigrations(upgradeDatabase);
  assert.deepEqual(isolated.slice(0, -1), applied);
  assert.equal(isolated.at(-1).split(":")[0], isolationName);
  assert.deepEqual(snapshot(upgradeDatabase), before);
  assert.deepEqual(snapshot(upgradeDatabase, true), beforeIsolation);
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  await verifyFiles(attachments, fileManifest(upgradeDatabase));
  output(migrate(isolationConfig, upgradeDatabase));
  assert.deepEqual(appliedMigrations(upgradeDatabase), isolated);

  phase = "restore-seven-migration-foundation";
  const foundationReturn = "fbe_foundation_seven_return";
  runDocker(["exec", container, "createdb", "-U", user, foundationReturn]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", foundationReturn], { input: foundationArchive });
  assert.deepEqual(appliedMigrations(foundationReturn), applied);
  assert.deepEqual(snapshot(foundationReturn), before);
  assert.deepEqual(snapshot(foundationReturn, true), beforeIsolation);
  assert.deepEqual(readLedger(foundationReturn), legacyLedger);
  verifyCenterPrivileges(foundationReturn);
  const foundationFiles = join(temp, "restored-foundation-attachments");
  await cp(archivedFiles, foundationFiles, { recursive: true });
  await verifyFiles(foundationFiles, fileManifest(foundationReturn));
  sql(foundationReturn, `
    INSERT INTO "PracticeChange" ("practiceId", "actorId", version, "previousSupervisorId", "supervisorId",
      state, "clinicalSimulation", reason)
    SELECT id, "supervisorId", 2, gen_random_uuid(), "supervisorId", state, false, 'Ensayo huérfano'
    FROM "Practice"
  `);
  assert.notEqual(migrate(isolationConfig, foundationReturn).status, 0);
  assert.equal(sql(foundationReturn, `SELECT to_regclass('public."GlobalIdentityEvent"') IS NULL`), "t");
  assert.equal(sql(foundationReturn, `SELECT count(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Center' AND column_name = 'trialOnly'`), "0");
  assert.deepEqual(appliedMigrations(foundationReturn), applied);

  phase = "upgrade-eight-to-center-setup-and-reconcile";
  sql(upgradeDatabase, `INSERT INTO "GlobalIdentityEvent" ("actorId", "targetId", action)
    SELECT a.id, t.id, 'SYNTHETIC_ACCOUNT_DISABLE' FROM "UserAccount" a CROSS JOIN "UserAccount" t
    WHERE a."authUserId" = 'profesional' AND t."authUserId" = 'pasante'`);
  const beforeSetup = snapshot(upgradeDatabase, true, true);
  assert.equal(beforeSetup.find(row => row.table === "GlobalIdentityEvent")?.rows, 1);
  assert.equal(beforeSetup.length, before.length + 3);
  const isolationArchive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  const setupDirectory = join(temp, "setup");
  await cp(isolationDirectory, setupDirectory, { recursive: true });
  await cp(join(migrations, setupName), join(setupDirectory, setupName), { recursive: true });
  const setupConfig = join(temp, "setup.config.mjs");
  await selectMigrations(setupDirectory, setupConfig);
  output(migrate(setupConfig, upgradeDatabase));
  const configured = appliedMigrations(upgradeDatabase);
  assert.deepEqual(configured.slice(0, -1), isolated);
  assert.equal(configured.at(-1).split(":")[0], setupName);
  assert.deepEqual(snapshot(upgradeDatabase, true, true), beforeSetup);
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  assert.deepEqual(fileManifest(upgradeDatabase), manifest);
  await verifyFiles(attachments, manifest);
  assert.equal(sql(upgradeDatabase, `SELECT (SELECT count(*) FROM "CenterProvisioner")
    + (SELECT count(*) FROM "CenterSetup") + (SELECT count(*) FROM "AccountInvitation"
      WHERE "revokedAt" IS NOT NULL OR "acceptedById" IS NOT NULL OR "requestKey" IS NOT NULL OR fingerprint IS NOT NULL)`), "0");
  const otherCenter = randomUUID();
  pg(upgradeDatabase, [], `
    BEGIN;
    INSERT INTO "Center" (id, slug, name, kind, status, "trialOnly")
      VALUES ('${otherCenter}', 'contraste', 'Centro de contraste', 'INDEPENDENT_CENTER', 'ACTIVE', true);
    INSERT INTO "CenterSetup" ("centerId", "ownerId", "brandName", "brandColor", fingerprint)
      SELECT '${center}', id, 'Ensayo', '#225d70', repeat('a', 64) FROM "UserAccount" WHERE "authUserId" = 'profesional';
    SET LOCAL ROLE fbe_runtime;
    DO $acl$
    DECLARE command text;
      responsible uuid := (SELECT id FROM "UserAccount" WHERE "authUserId" = 'profesional');
    BEGIN
      PERFORM set_config('fbe.center_id', '${center}', true);
      IF fbe_center_member_removable(responsible) IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'The local owner must be protected';
      END IF;
      IF fbe_revoke_center_membership(responsible) IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'The owner membership cannot be revoked through the database function';
      END IF;
      PERFORM set_config('fbe.center_id', '${otherCenter}', true);
      IF fbe_center_member_removable(responsible) IS DISTINCT FROM true
        OR fbe_center_member_removable(gen_random_uuid()) IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'The owner check must not distinguish external and unknown accounts';
      END IF;
      FOREACH command IN ARRAY ARRAY[
        $sql$INSERT INTO "CenterProvisioner" SELECT id FROM "UserAccount" LIMIT 1$sql$,
        $sql$UPDATE "CenterSetup" SET "brandName" = 'Fuera de alcance'$sql$,
        $sql$SELECT "ownerId" FROM "CenterSetup"$sql$,
        $sql$SELECT fingerprint FROM "CenterSetup"$sql$,
        $sql$SELECT fbe_setup_center(gen_random_uuid(), 'centro-no-autorizado', 'Ensayo',
          'PRIVATE_PRACTICE'::"CenterKind", 'Ensayo', '#225d70', repeat('a', 64), true)$sql$
      ] LOOP
        BEGIN
          EXECUTE command;
          RAISE EXCEPTION 'Unexpected setup privilege: %', command;
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;
      END LOOP;
    END $acl$;
    ROLLBACK;
  `);
  output(migrate(setupConfig, upgradeDatabase));
  assert.deepEqual(appliedMigrations(upgradeDatabase), configured);

  phase = "restore-eight-migration-isolation";
  const isolationReturn = "fbe_isolation_eight_return";
  runDocker(["exec", container, "createdb", "-U", user, isolationReturn]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", isolationReturn], { input: isolationArchive });
  assert.deepEqual(appliedMigrations(isolationReturn), isolated);
  assert.deepEqual(snapshot(isolationReturn, true, true), beforeSetup);
  assert.equal(sql(isolationReturn, `SELECT to_regclass('public."CenterSetup"') IS NULL`), "t");
  assert.deepEqual(readLedger(isolationReturn), legacyLedger);
  assert.deepEqual(fileManifest(isolationReturn), manifest);
  const isolationFiles = join(temp, "restored-isolation-attachments");
  await cp(archivedFiles, isolationFiles, { recursive: true });
  await verifyFiles(isolationFiles, manifest);

  phase = "upgrade-nine-to-copilot-and-restore-nine";
  // The ACL challenge above is rolled back. Retain a synthetic owner and
  // provisioner in the schema 9 archive so empty tables cannot pass the check.
  pg(upgradeDatabase, [], `
    INSERT INTO "CenterProvisioner" ("accountId")
      SELECT id FROM "UserAccount" WHERE "authUserId" = 'profesional';
    INSERT INTO "CenterSetup" ("centerId", "ownerId", "brandName", "brandColor", fingerprint)
      SELECT '${center}', "accountId", 'Fundación de ensayo', '#225d70', repeat('b', 64) FROM "CenterProvisioner";
  `);
  const beforeCopilot = snapshot(upgradeDatabase, true, false, true);
  assert.equal(beforeCopilot.length, beforeSetup.length + 2);
  for (const table of ["CenterSetup", "CenterProvisioner"]) {
    assert.equal(beforeCopilot.find(row => row.table === table)?.rows, 1);
  }
  const setupArchive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  await cp(join(migrations, copilotName), join(setupDirectory, copilotName), { recursive: true });
  output(migrate(setupConfig, upgradeDatabase));
  const copilot = appliedMigrations(upgradeDatabase);
  assert.deepEqual(copilot.slice(0, -1), configured);
  assert.equal(copilot.at(-1).split(":")[0], copilotName);
  assert.deepEqual(snapshot(upgradeDatabase, true, false, true), beforeCopilot);
  assert.equal(sql(upgradeDatabase, 'SELECT count(*) FROM "CenterCopilot"'), "0");
  const defaultsAndPrivileges = pg(upgradeDatabase, [], `
    BEGIN;
    SET LOCAL ROLE fbe_runtime;
    SET LOCAL fbe.center_id = '${center}';
    INSERT INTO "CenterCopilot" ("centerId") VALUES ('${center}')
      RETURNING NOT (enabled OR prepare OR organize OR review OR question OR history) AND version = 1;
    SELECT has_table_privilege(current_user, 'public."CenterCopilot"', 'UPDATE')
      AND NOT has_table_privilege(current_user, 'public."CenterCopilot"', 'DELETE, TRUNCATE');
    ROLLBACK;
  `);
  assert.equal(defaultsAndPrivileges, "t\nt");
  assert.equal(sql(upgradeDatabase, 'SELECT count(*) FROM "CenterCopilot"'), "0");
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  assert.deepEqual(fileManifest(upgradeDatabase), manifest);
  await verifyFiles(attachments, manifest);
  output(migrate(setupConfig, upgradeDatabase));
  assert.deepEqual(appliedMigrations(upgradeDatabase), copilot);
  const setupReturn = "fbe_setup_nine_return";
  runDocker(["exec", container, "createdb", "-U", user, setupReturn]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", setupReturn], { input: setupArchive });
  assert.deepEqual(appliedMigrations(setupReturn), configured);
  assert.deepEqual(snapshot(setupReturn, true, false, true), beforeCopilot);
  assert.equal(sql(setupReturn, `SELECT to_regclass('public."CenterCopilot"') IS NULL`), "t");
  assert.deepEqual(readLedger(setupReturn), legacyLedger);
  assert.deepEqual(fileManifest(setupReturn), manifest);
  const setupFiles = join(temp, "restored-setup-attachments");
  await cp(archivedFiles, setupFiles, { recursive: true });
  await verifyFiles(setupFiles, manifest);

  phase = "upgrade-ten-to-catalog-and-restore-ten";
  const beforeCatalog = snapshot(upgradeDatabase, true, false, true);
  const catalogArchive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  const catalogName = "202612280001_service_catalog";
  await cp(join(migrations, catalogName), join(setupDirectory, catalogName), { recursive: true });
  output(migrate(setupConfig, upgradeDatabase));
  const catalog = appliedMigrations(upgradeDatabase);
  assert.deepEqual(catalog.slice(0, -1), copilot);
  assert.equal(catalog.at(-1).split(":")[0], "202612280001_service_catalog");
  assert.deepEqual(snapshot(upgradeDatabase, true, false, true, true), beforeCatalog);
  assert.equal(sql(upgradeDatabase, `SELECT count(*) FROM "ServiceDefinition"
    WHERE published OR "publicDescription" <> '' OR "creationKey" IS NOT NULL OR "quotaPeriod" IS NOT NULL OR "quotaCount" IS NOT NULL`), "0");
  assert.equal(sql(upgradeDatabase, 'SELECT count(*) FROM "ServiceProfessional" WHERE "priceMinor" IS NOT NULL'), "0");
  assert.equal(sql(upgradeDatabase, 'SELECT count(*) FROM "CenterCatalog"'), "0");
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  await verifyFiles(setupFiles, fileManifest(upgradeDatabase));
  output(migrate(setupConfig, upgradeDatabase));
  assert.deepEqual(appliedMigrations(upgradeDatabase), catalog);
  const catalogReturn = "fbe_catalog_ten_return";
  runDocker(["exec", container, "createdb", "-U", user, catalogReturn]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", catalogReturn], { input: catalogArchive });
  assert.deepEqual(appliedMigrations(catalogReturn), copilot);
  assert.deepEqual(snapshot(catalogReturn, true, false, true), beforeCatalog);
  assert.deepEqual(readLedger(catalogReturn), legacyLedger);
  await verifyFiles(setupFiles, fileManifest(catalogReturn));

  phase = "upgrade-eleven-to-directory-and-restore-eleven";
  const beforeDirectory = snapshot(upgradeDatabase, true, false, true);
  const directoryArchive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  const directoryName = "202612280002_center_directory";
  await cp(join(migrations, directoryName), join(setupDirectory, directoryName), { recursive: true });
  output(migrate(setupConfig, upgradeDatabase));
  const directory = appliedMigrations(upgradeDatabase);
  assert.deepEqual(directory.slice(0, -1), catalog);
  assert.equal(directory.at(-1).split(":")[0], "202612280002_center_directory");
  assert.deepEqual(snapshot(upgradeDatabase, true, false, true), beforeDirectory);
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  const directoryReturn = "fbe_directory_eleven_return";
  runDocker(["exec", container, "createdb", "-U", user, directoryReturn]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", directoryReturn], { input: directoryArchive });
  assert.deepEqual(appliedMigrations(directoryReturn), catalog);
  assert.deepEqual(snapshot(directoryReturn, true, false, true), beforeDirectory);
  await verifyFiles(setupFiles, fileManifest(directoryReturn));

  phase = "upgrade-twelve-to-schedule-and-restore-twelve";
  const beforeSchedule = snapshot(upgradeDatabase, true, false, true);
  const scheduleArchive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  await cp(join(migrations, "202612280003_agenda_capacity"), join(setupDirectory, "202612280003_agenda_capacity"), { recursive: true });
  output(migrate(setupConfig, upgradeDatabase));
  const schedule = appliedMigrations(upgradeDatabase);
  assert.deepEqual(schedule.slice(0, -1), directory);
  assert.equal(schedule.at(-1).split(":")[0], "202612280003_agenda_capacity");
  assert.deepEqual(snapshot(upgradeDatabase, true, false, true, false, true), beforeSchedule);
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  const scheduleReturn = "fbe_schedule_twelve_return";
  runDocker(["exec", container, "createdb", "-U", user, scheduleReturn]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", scheduleReturn], { input: scheduleArchive });
  assert.deepEqual(appliedMigrations(scheduleReturn), directory);
  assert.deepEqual(snapshot(scheduleReturn, true, false, true), beforeSchedule);
  await verifyFiles(setupFiles, fileManifest(scheduleReturn));

  phase = "upgrade-thirteen-to-inquiries-and-restore-thirteen";
  const beforeInquiries = snapshot(upgradeDatabase, true, false, true);
  const inquiryArchive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  await cp(join(migrations, "202612280004_synthetic_inquiries"), join(setupDirectory, "202612280004_synthetic_inquiries"), { recursive: true });
  output(migrate(setupConfig, upgradeDatabase));
  const inquiry = appliedMigrations(upgradeDatabase);
  assert.deepEqual(inquiry.slice(0, -1), schedule);
  assert.equal(inquiry.at(-1).split(":")[0], "202612280004_synthetic_inquiries");
  assert.deepEqual(snapshot(upgradeDatabase, true, false, true, false, false, true), beforeInquiries);
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  const inquiryReturn = "fbe_inquiry_thirteen_return";
  runDocker(["exec", container, "createdb", "-U", user, inquiryReturn]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", inquiryReturn], { input: inquiryArchive });
  assert.deepEqual(appliedMigrations(inquiryReturn), schedule);
  assert.deepEqual(snapshot(inquiryReturn, true, false, true), beforeInquiries);
  await verifyFiles(setupFiles, fileManifest(inquiryReturn));

  phase = "upgrade-fourteen-to-checkout-and-restore-fourteen";
  const beforeCheckout = snapshot(upgradeDatabase, true, false, true);
  const checkoutArchive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  await cp(join(migrations, "202612290001_inquiry_checkout"), join(setupDirectory, "202612290001_inquiry_checkout"), { recursive: true });
  output(migrate(setupConfig, upgradeDatabase));
  const checkout = appliedMigrations(upgradeDatabase);
  assert.deepEqual(checkout.slice(0, -1), inquiry);
  assert.equal(checkout.at(-1).split(":")[0], "202612290001_inquiry_checkout");
  assert.deepEqual(snapshot(upgradeDatabase, true, false, true, false, false, false, true), beforeCheckout);
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  const checkoutReturn = "fbe_checkout_fourteen_return";
  runDocker(["exec", container, "createdb", "-U", user, checkoutReturn]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", checkoutReturn], { input: checkoutArchive });
  assert.deepEqual(appliedMigrations(checkoutReturn), inquiry);
  assert.deepEqual(snapshot(checkoutReturn, true, false, true), beforeCheckout);
  await verifyFiles(setupFiles, fileManifest(checkoutReturn));

  phase = "upgrade-checkout-to-forms-and-restore-fifteen";
  const beforeForms = snapshot(upgradeDatabase, true, false, true);
  const formsArchive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  await cp(join(migrations, "202612300001_synthetic_note_forms"),
    join(setupDirectory, "202612300001_synthetic_note_forms"), { recursive: true });
  output(migrate(setupConfig, upgradeDatabase));
  const forms = appliedMigrations(upgradeDatabase);
  assert.deepEqual(forms.slice(0, -1), checkout);
  assert.equal(forms.at(-1).split(":")[0], "202612300001_synthetic_note_forms");
  assert.deepEqual(snapshot(upgradeDatabase, true, false, true, false, false, false, false, true), beforeForms);
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  const formsReturn = "fbe_forms_fifteen_return";
  runDocker(["exec", container, "createdb", "-U", user, formsReturn]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", formsReturn], { input: formsArchive });
  assert.deepEqual(appliedMigrations(formsReturn), checkout);
  assert.deepEqual(snapshot(formsReturn, true, false, true), beforeForms);
  await verifyFiles(setupFiles, fileManifest(formsReturn));

  phase = "upgrade-forms-to-rights-and-restore-sixteen";
  const beforeRights = snapshot(upgradeDatabase, true, false, true);
  const rightsArchive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  await cp(join(migrations, "202612310001_rights_intake"), join(setupDirectory, "202612310001_rights_intake"), { recursive: true });
  output(migrate(setupConfig, upgradeDatabase));
  const rights = appliedMigrations(upgradeDatabase);
  assert.deepEqual(rights.slice(0, -1), forms);
  assert.equal(rights.at(-1).split(":")[0], "202612310001_rights_intake");
  assert.deepEqual(snapshot(upgradeDatabase, true, false, true, false, false, false, false, false, true), beforeRights);
  assert.equal(sql(upgradeDatabase, 'SELECT count(*) FROM "RightsIntake"'), "0");
  assert.equal(sql(upgradeDatabase, 'SELECT count(*) FROM "RightsOperation"'), "0");
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  await verifyFiles(setupFiles, fileManifest(upgradeDatabase));
  const rightsReturn = "fbe_rights_sixteen_return";
  runDocker(["exec", container, "createdb", "-U", user, rightsReturn]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", rightsReturn], { input: rightsArchive });
  assert.deepEqual(appliedMigrations(rightsReturn), forms);
  assert.deepEqual(snapshot(rightsReturn, true, false, true), beforeRights);
  assert.deepEqual(readLedger(rightsReturn), legacyLedger);
  await verifyFiles(setupFiles, fileManifest(rightsReturn));

  phase = "upgrade-rights-to-public-and-restore-seventeen";
  const beforePublic = snapshot(upgradeDatabase, true, false, true);
  const publicArchive = runDocker(["exec", container, "pg_dump", "-Fc", "-U", user, upgradeDatabase]);
  output(migrate(config, upgradeDatabase));
  const entry = appliedMigrations(upgradeDatabase);
  assert.deepEqual(entry.slice(0, -1), rights);
  assert.equal(entry.at(-1).split(":")[0], "202612310002_public_rights");
  assert.deepEqual(snapshot(upgradeDatabase, true, false, true, false, false, false, false, false, false, true), beforePublic);
  for (const relation of ["RightsChallenge", "RightsThrottle"]) {
    assert.equal(sql(upgradeDatabase, `SELECT count(*) FROM "${relation}"`), "0");
  }
  assert.deepEqual(readLedger(upgradeDatabase), legacyLedger);
  await verifyFiles(setupFiles, fileManifest(upgradeDatabase));
  const publicReturn = "fbe_public_seventeen_return";
  runDocker(["exec", container, "createdb", "-U", user, publicReturn]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", publicReturn], { input: publicArchive });
  assert.deepEqual(appliedMigrations(publicReturn), rights);
  assert.deepEqual(snapshot(publicReturn, true, false, true), beforePublic);
  assert.deepEqual(readLedger(publicReturn), legacyLedger);
  await verifyFiles(setupFiles, fileManifest(publicReturn));

  phase = "exercise-audited-ledger-and-durable-worker-after-upgrade";
  const exercise = `
    import assert from "node:assert/strict";
    import { foundationOperationalClient, prisma } from "@fbe/database";
    import { dispatchReminders } from "./apps/worker/dist/index.js";
    try {
      const [{ workerRole }] = await prisma.$queryRaw\`SELECT current_user::text AS "workerRole"\`;
      assert.equal(workerRole, "fbe_runtime");
      assert.equal(await prisma.person.count(), 0);
      assert.equal(await foundationOperationalClient().person.count(), 5);
      const first = await dispatchReminders();
      assert.deepEqual(first, { attempted: 1, delivered: 1, skipped: 0 });
      assert.equal((await dispatchReminders()).attempted, 0);
      console.log(JSON.stringify({ workerRole, reminderDeliveries: first.delivered }));
    } finally { await prisma.$disconnect(); }
  `;
  const workerUrl = new URL(runtimeEnv.DATABASE_URL);
  workerUrl.username = "fbe_runtime";
  workerUrl.password = runtimePassword;
  const observed = JSON.parse(output(execute(process.execPath, ["--input-type=module", "--eval", exercise],
    { env: { ...runtimeEnv, DATABASE_URL: workerUrl.toString() } })));

  // This disposable upgraded database has finished its functional checks.
  // The return exercises below use separate copies of the original archives.
  phase = "verify-runtime-policy-coverage";
  const checkRuntime = (url, expected) => output(execute(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { assertCenterRuntime } from "@fbe/access-policy";
    import { prisma } from "@fbe/database";
    try {
      if (process.argv[1] === "allow") await assertCenterRuntime();
      else await assert.rejects(assertCenterRuntime(), /role subject to row security/);
    } finally { await prisma.$disconnect(); }
  `, expected], { env: { ...runtimeEnv, FBE_CENTER_TRIAL: "false", DATABASE_URL: url } }));
  sql(upgradeDatabase, `INSERT INTO "Center" (slug, name, kind, status, "trialOnly")
    VALUES ('retirado', 'Centro de prueba retirado', 'PRIVATE_PRACTICE', 'DISABLED', false)`);
  checkRuntime(runtimeEnv.DATABASE_URL, "deny");
  checkRuntime(workerUrl.toString(), "allow");
  sql(upgradeDatabase, 'ALTER TABLE "NoteTemplate" DISABLE ROW LEVEL SECURITY');
  try {
    checkRuntime(workerUrl.toString(), "deny");
  } finally {
    sql(upgradeDatabase, 'ALTER TABLE "NoteTemplate" ENABLE ROW LEVEL SECURITY');
  }
  checkRuntime(workerUrl.toString(), "allow");
  for (const table of ["RightsIntake", "RightsOperation", "RightsChallenge", "RightsThrottle"]) {
    sql(upgradeDatabase, `ALTER TABLE "${table}" DISABLE ROW LEVEL SECURITY`);
    try { checkRuntime(workerUrl.toString(), "deny"); }
    finally { sql(upgradeDatabase, `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`); }
    checkRuntime(workerUrl.toString(), "allow");
  }
  sql(upgradeDatabase, 'DROP POLICY center_scope ON "ClinicalNote"');
  checkRuntime(workerUrl.toString(), "deny");

  phase = "restore-original-schema-in-isolation";
  const restoreStarted = performance.now();
  runDocker(["exec", container, "createdb", "-U", user, returnDatabase]);
  runDocker(["exec", "-i", container, "pg_restore", "--exit-on-error", "-U", user, "-d", returnDatabase], { input: archive });
  await cp(archivedFiles, returnedFiles, { recursive: true });
  const restoreMs = Math.round(performance.now() - restoreStarted);
  assert.deepEqual(appliedMigrations(returnDatabase), previousHistory);
  assert.equal(sql(returnDatabase, `SELECT to_regclass('public."Center"') IS NULL`), "t");
  assert.deepEqual(snapshot(returnDatabase), before);
  assert.deepEqual(readLedger(returnDatabase), legacyLedger);
  assert.deepEqual(fileManifest(returnDatabase), manifest);
  await verifyFiles(returnedFiles, manifest);

  phase = "reject-orphaned-authorship-without-partial-migration";
  sql(returnDatabase, `UPDATE "PaymentApplication" SET "actorId" = gen_random_uuid()`);
  const rejected = migrate(legacyConfig, returnDatabase);
  assert.notEqual(rejected.status, 0);
  const postgresLog = docker(["logs", container]);
  assert.equal(postgresLog.status, 0);
  assert.match(Buffer.concat([postgresLog.stdout, postgresLog.stderr]).toString(),
    /FOUNDATION_MIGRATION_MISSING_AUTHOR PaymentApplication\.actorId/);
  assert.equal(sql(returnDatabase, `SELECT to_regclass('public."Center"') IS NULL`), "t");
  assert.deepEqual(appliedMigrations(returnDatabase), previousHistory);

  if (trial) {
    phase = "two-center-postgresql-and-chromium";
    const trialDatabase = "fbe_center_trial";
    runDocker(["exec", container, "createdb", "-U", user, trialDatabase]);
    pg(trialDatabase, [], `
      GRANT USAGE ON SCHEMA public TO fbe_runtime;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO fbe_runtime;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO fbe_runtime;
    `);
    output(migrate(config, trialDatabase));
    const trialRuntime = new URL(workerUrl);
    trialRuntime.pathname = `/${trialDatabase}`;
    const trialEnv = {
      ...runtimeEnv, DATABASE_URL: databaseUrl(trialDatabase), FBE_TRIAL_RUNTIME_URL: trialRuntime.toString(),
      WEB_ORIGIN: process.env.FBE_TRIAL_WEB_ORIGIN ?? "http://localhost:3000",
      BETTER_AUTH_URL: process.env.FBE_TRIAL_API_ORIGIN ?? "http://localhost:3001",
      FBE_FIXTURE_DIRECTORY: temp,
      FBE_COPILOT_PREVIEW: preview ? "true" : "false",
    };
    output(execute("pnpm", ["exec", "tsx", "database/seed.ts"],
      { env: { ...trialEnv, ALLOW_SYNTHETIC_SEED: "true" } }));
    if (preview) await interactiveTrial(trialEnv);
    else output(execute(process.execPath, ["scripts/verify-center-trial.mjs"], { env: trialEnv, timeout: 240_000 }));
  }

  console.log(JSON.stringify({
    legacyMigrations: previousHistory.length, upgradedMigrations: applied.length, returnedMigrations: previousHistory.length,
    reconciledTables: before.length, legacyRows: Object.fromEntries(before.filter(item => item.rows > 0).map(item => [item.table, item.rows])),
    rowDigestsMatched: true, attachmentsVerified: manifest.length, orphanedAuthorshipRejectedAtomically: true,
    runtimeCenterPrivilegesVerified: true, runtimeAccountBridgeVerified: true,
    disabledCenterOwnerRejected: true, missingCenterPolicyRejected: true,
    isolatedMigrations: isolated.length, returnedFromIsolation: applied.length,
    inconsistentIsolationUpgradeRejectedAtomically: true,
    configuredMigrations: configured.length, returnedFromSetup: isolated.length, setupRuntimePrivilegesVerified: true,
    reconciledIsolationTables: beforeSetup.length, centerOwnerScopeVerified: true,
    publicMigrations: entry.length, returnedFromPublic: rights.length, reconciledPublicTables: beforePublic.length,
    rightsMigrations: rights.length, returnedFromRights: forms.length, reconciledRightsTables: beforeRights.length,
    formMigrations: forms.length, returnedFromForms: checkout.length, reconciledFormTables: beforeForms.length,
    checkoutMigrations: checkout.length, returnedFromCheckout: inquiry.length, reconciledCheckoutTables: beforeCheckout.length,
    inquiryMigrations: inquiry.length, returnedFromInquiries: schedule.length, reconciledInquiryTables: beforeInquiries.length,
    scheduleMigrations: schedule.length, returnedFromSchedule: directory.length, reconciledScheduleTables: beforeSchedule.length,
    directoryMigrations: directory.length, returnedFromDirectory: catalog.length, reconciledDirectoryTables: beforeDirectory.length,
    catalogMigrations: catalog.length, returnedFromCatalog: copilot.length, reconciledCatalogTables: beforeCatalog.length,
    copilotMigrations: copilot.length, returnedFromCopilot: configured.length, reconciledSetupTables: beforeCopilot.length,
    setupOwnerAndGrantReconciled: true, copilotRuntimePrivilegesVerified: true,
    copilotInitiallyOff: true, copilotChromiumVerified: trial,
    twoCenterChromiumVerified: trial && !preview,
    ownership, ledger: legacyLedger, ...observed, captureMs, upgradeMs, restoreMs,
  }, null, 2));
} catch (error) {
  const message = error.message.replaceAll(password, "[redacted]").replaceAll(runtimePassword, "[redacted]")
    .replaceAll(authKey, "[redacted]");
  console.error(`Foundation rehearsal failed at ${phase}: ${message}`);
  process.exitCode = 1;
} finally {
  if (started) {
    const cleanup = docker(["rm", "--force", "--volumes", container]);
    if (cleanup.status !== 0) {
      console.error("The named disposable rehearsal container could not be removed.");
      process.exitCode = 1;
    }
  }
  await rm(temp, { recursive: true, force: true });
}
