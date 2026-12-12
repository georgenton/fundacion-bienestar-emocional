import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { FOUNDATION_CENTER_ID as foundation } from "@fbe/access-policy";
import { prisma } from "@fbe/database";
import { verifyNewStaff } from "./verify-new-staff.mjs";

export async function verifyCenterSetup({
  actors, admin, exclusive: owner, desk, clinician, browser, web, api, call, button, select, evidence, outbox,
  foundationName, foundationCase, foundationDraft,
}) {
  const shared = actors.professional;
  const parameters = {
    kind: "INDEPENDENT_CENTER", name: "Consultorio Horizonte", slug: "consultorio-horizonte",
    brandName: "Horizonte Bienestar", brandColor: "#245d70", professional: false,
    confirmedOwnerId: actors.professionalB.accountId, acceptResponsibility: true,
  };
  const invitee = { email: shared.email, displayName: "Psicóloga sintética", roleCode: "PROFESSIONAL" };
  assert.equal((await call(admin, null, "center-setup", parameters, 403)).code, "CENTER_CREATION_FORBIDDEN");
  assert.deepEqual(await call(admin, null, "center-setup/access"), { allowed: false, trial: true });
  await call(owner, null, "center-setup", { ...parameters, roleCode: "FINANCE" }, 400);
  await call(owner, null, "center-setup", { ...parameters, acceptResponsibility: false }, 400);
  await call(owner, null, "center-setup", { ...parameters, acceptResponsibility: undefined }, 400);
  const changed = await call(owner, null, "center-setup", { ...parameters, confirmedOwnerId: shared.accountId }, 409);
  assert.equal(changed.code, "CENTER_RESPONSIBLE_CHANGED");
  assert.equal(await prisma.center.count({ where: { slug: parameters.slug } }), 0);

  async function capture(page, name, width = 1440, options = {}) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Desborde en ${name}`);
    if (!evidence) return;
    await mkdir(evidence, { recursive: true, mode: 0o700 });
    await page.screenshot({ path: resolve(evidence, `${name}.png`), fullPage: true, maskColor: "#e5efe7", ...options });
  }

  async function fillIdentity(kind, name) {
    await owner.getByLabel("Tipo de centro").selectOption(kind);
    await owner.getByLabel("Nombre del centro").fill(name);
  }
  const next = () => button(owner, "Continuar").click();
  await button(owner, "Configurar centro").click();
  await fillIdentity(parameters.kind, parameters.name);
  assert.equal(await owner.getByLabel("Identificador del centro").inputValue(), parameters.slug);
  await capture(owner, "alta-1-identidad");
  await next();
  await owner.getByLabel("Nombre de la marca").fill(parameters.brandName);
  await button(owner, "Concentración").click();
  await capture(owner, "alta-2-apariencia-escritorio");
  await capture(owner, "alta-2-apariencia-movil", 390);
  await next();
  await owner.getByRole("checkbox", { name: /Asumo la administración/ }).check();
  await owner.getByRole("checkbox", { name: /Invitar a una persona/ }).check();
  await owner.getByLabel("Nombre de la persona").fill(invitee.displayName);
  await owner.getByLabel("Correo sintético").fill(invitee.email);
  await owner.getByLabel("Rol de la invitación").selectOption(invitee.roleCode);
  await capture(owner, "alta-3-equipo", 1440, { mask: [owner.getByLabel("Correo sintético")] });
  await next();
  await capture(owner, "alta-4-revision", 390, { mask: [owner.getByText(invitee.email, { exact: true })] });
  await capture(owner, "alta-4-revision-320", 320, { mask: [owner.getByText(invitee.email, { exact: true })] });
  await owner.setViewportSize({ width: 1440, height: 900 });
  const lost = async route => {
    const response = await route.fetch();
    assert.equal(response.status(), 201);
    await route.abort("failed");
  };
  const setupPath = `${api}/api/center-setup`;
  const invitationPath = `${api}/api/invitations`;
  await owner.route(setupPath, lost, { times: 1 });
  await button(owner, "Activar centro").click();
  await owner.getByRole("alert").filter({ hasText: /no fue posible conectar/i }).waitFor();
  await owner.route(invitationPath, lost, { times: 1 });
  await button(owner, "Reintentar").click();
  await owner.getByRole("alert").filter({ hasText: /no fue posible conectar/i }).waitFor();
  await button(owner, "Reintentar").click();
  await owner.getByRole("heading", { name: "Centro activado" }).waitFor();
  const center = await prisma.center.findUniqueOrThrow({ where: { slug: parameters.slug }, include: { setup: true } });
  assert(center.trialOnly);
  assert.equal(center.setup.ownerId, actors.professionalB.accountId);
  assert.equal(center.setup.brandName, parameters.brandName);
  assert.equal(center.setup.brandColor, parameters.brandColor);
  assert.equal(await prisma.accountInvitation.count({ where: { centerId: center.id } }), 1);
  assert.equal(await prisma.auditEvent.count({ where: { centerId: center.id, action: "CENTER_CREATE" } }), 1);
  assert.deepEqual((await call(owner, center.id, "me")).roleCodes, ["OPERATIONS_ADMIN"]);
  await call(owner, center.id, `clinical/cases/${foundationCase}`, undefined, 404);
  await call(owner, null, "center-setup", { ...parameters, brandColor: "#112233" }, 409);
  await owner.getByRole("link", { name: "Ir a la agenda" }).click();
  await owner.getByRole("heading", { name: "Agenda", exact: true }).waitFor();
  await owner.reload();
  await owner.getByRole("heading", { name: "Agenda", exact: true }).waitFor();
  assert.equal(await owner.getByLabel("Centro de trabajo").inputValue(), center.id);
  await owner.getByText(parameters.brandName, { exact: true }).waitFor();
  await button(owner, "Equipo").click();
  await owner.getByText(invitee.email, { exact: false }).waitFor();
  await capture(owner, "equipo-320", 320, { mask: [owner.getByText(invitee.email, { exact: false })] });
  await owner.setViewportSize({ width: 1440, height: 900 });
  assert((await call(owner, center.id, "invitations/team")).invitations.every(item => item.email === invitee.email));
  assert(!(await call(admin, foundation, "invitations/team")).invitations.some(item => item.email === invitee.email));
  await call(admin, center.id, "invitations/team", undefined, 403);
  await call(desk, center.id, "invitations", invitee, 403);
  await call(owner, center.id, "invitations", { ...invitee, roleCode: "CLINICAL_COORDINATOR" }, 400);

  async function message(invitationId) {
    const file = resolve(outbox, `${invitationId}.json`);
    const { activationUrl } = JSON.parse(await readFile(file, "utf8"));
    const token = new URLSearchParams(new URL(activationUrl).hash.slice(1)).get("token");
    assert(token, "La invitación no está en el buzón privado");
    return { activationUrl, token };
  }
  async function issue(invite) {
    const sent = await call(owner, center.id, "invitations", invite);
    return { ...sent, ...await message(sent.id) };
  }
  const initialInvitation = await prisma.accountInvitation.findFirstOrThrow({ where: { centerId: center.id } });
  const original = await message(initialInvitation.id);
  await call(admin, center.id, "invitations/preview", { token: original.token }, 400);
  await call(admin, center.id, "invitations/accept", { token: original.token }, 400);
  await call(clinician, foundation, "invitations/preview", { token: original.token }, 400);
  await call(clinician, center.id, "invitations/accept", { token: original.token, roleCode: "OPERATIONS_ADMIN" }, 400);
  const readIdentity = () => prisma.userAccount.findUniqueOrThrow({ where: { id: shared.accountId },
    select: { authUserId: true, mfaRequired: true, personId: true, authUser: {
      select: { emailVerified: true, twoFactorEnabled: true, authAccounts: { select: { password: true } } },
    } },
  });
  const originalIdentity = await readIdentity();
  assert.equal(originalIdentity.authUser.emailVerified, false);
  assert.equal(await prisma.centerMembership.count({ where: { centerId: center.id, accountId: shared.accountId } }), 0);
  const acceptor = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const openInvitation = async (page, url) => {
    try { await page.goto(url); } catch { throw new Error("No se pudo abrir la invitación privada"); }
  };
  await openInvitation(acceptor, original.activationUrl);
  await button(acceptor, "Usar mi cuenta existente").click();
  await acceptor.getByLabel("Correo de acceso").fill(shared.email);
  await acceptor.getByLabel("Contraseña").fill(shared.password);
  await button(acceptor, "Iniciar sesión").click();
  await acceptor.getByLabel("Código TOTP").fill(await createOTP(base32.decode(shared.totpSecret)).totp());
  await button(acceptor, "Verificar").click();
  await acceptor.getByRole("heading", { name: parameters.name, exact: true }).waitFor();
  await acceptor.getByText("Rol ofrecido:").waitFor();
  assert.equal(await prisma.centerMembership.count({ where: { centerId: center.id, accountId: shared.accountId } }), 0);
  assert.equal(new URL(acceptor.url()).hash, "");

  // A failure after creating local records must roll all of them back, including consumption.
  try {
    await prisma.$executeRawUnsafe(`CREATE FUNCTION fbe_test_reject_accept() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic transaction interruption'; END $$`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER fbe_test_reject_accept BEFORE UPDATE ON "AccountInvitation"
      FOR EACH ROW WHEN (OLD.id = '${initialInvitation.id}'::uuid) EXECUTE FUNCTION fbe_test_reject_accept()`);
    await call(clinician, center.id, "invitations/accept", { token: original.token }, 500);
    assert.equal(await prisma.person.count({ where: { centerId: center.id, contactEmail: shared.email } }), 0);
    assert.equal(await prisma.accountRole.count({ where: { centerId: center.id, accountId: shared.accountId } }), 0);
    assert.equal((await prisma.accountInvitation.findUniqueOrThrow({ where: { id: initialInvitation.id } })).usedAt, null);
  } finally {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS fbe_test_reject_accept ON "AccountInvitation"');
    await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS fbe_test_reject_accept()");
  }
  await acceptor.route(`${api}/api/invitations/accept`, async route => {
    const [first, second] = await Promise.all([route.fetch(), route.fetch()]);
    assert.equal(first.status(), 201);
    assert.equal(second.status(), 201);
    assert.deepEqual(await first.json(), await second.json());
    await route.fulfill({ response: first });
  }, { times: 1 });
  await button(acceptor, "Aceptar invitación").click();
  await acceptor.getByRole("status").filter({ hasText: /Invitación aceptada/ }).waitFor();
  const memberships = await prisma.centerMembership.findMany({
    where: { accountId: shared.accountId, centerId: { in: [foundation, center.id] } },
    include: { person: true, roles: { include: { role: true } } },
  });
  assert.equal(memberships.length, 2);
  assert.equal(new Set(memberships.map(item => item.personId)).size, 2);
  assert(memberships.every(item => item.person.contactEmail === shared.email));
  assert.deepEqual(memberships.find(item => item.centerId === center.id).roles.map(grant => grant.role.code), ["PROFESSIONAL"]);
  assert.equal(await prisma.auditEvent.count({ where: { centerId: center.id, action: "ACCOUNT_INVITE_ACCEPT" } }), 1);
  assert(JSON.stringify(await readIdentity()) === JSON.stringify(originalIdentity), "La identidad global debe quedar intacta");
  await acceptor.getByRole("link", { name: "Entrar al centro" }).click();
  await acceptor.getByRole("heading", { name: "Agenda", exact: true }).waitFor();
  assert.equal(await acceptor.getByLabel("Centro de trabajo").inputValue(), center.id);
  await acceptor.locator(".journey-mobile-brand").getByText("HB", { exact: true }).waitFor();
  await capture(acceptor, "alta-horizonte-movil", 390);
  await capture(acceptor, "alta-horizonte-agenda");
  await select(acceptor, foundation);
  await button(acceptor, "Expediente").click();
  await acceptor.getByLabel("Caso del expediente").selectOption(foundationCase);
  assert.equal(await acceptor.getByRole("textbox", { name: "Contenido del borrador", exact: true }).inputValue(), foundationDraft);
  await acceptor.getByRole("img", { name: foundationName, exact: true }).filter({ visible: true }).first().waitFor();
  await capture(acceptor, "alta-fundacion-borrador");

  const expired = await issue({ ...invitee, email: actors.patient.email });
  await prisma.accountInvitation.update({ where: { id: expired.id }, data: {
    createdAt: new Date(Date.now() - 3_600_000), expiresAt: new Date(Date.now() - 1000),
  } });
  const expiredUser = await browser.newPage();
  const signed = await expiredUser.request.post(`${api}/api/auth/sign-in/email`, { headers: { origin: web },
    data: { email: actors.patient.email, password: actors.patient.password } });
  assert.equal(signed.status(), 200);
  await call(expiredUser, center.id, "invitations/accept", { token: expired.token }, 400);
  const revoked = await issue({ ...invitee, email: actors.patient.email });
  await call(owner, center.id, `invitations/${revoked.id}/revoke`, {});
  await call(expiredUser, center.id, "invitations/accept", { token: revoked.token }, 400);
  const mfa = await issue({ ...invitee, email: actors.patient.email });
  const issuer = { centerId: center.id, accountId: actors.professionalB.accountId };
  assert.equal((await prisma.accountRole.updateMany({ where: issuer, data: { endsAt: new Date() } })).count, 1);
  await call(expiredUser, center.id, "invitations/accept", { token: mfa.token }, 400);
  await prisma.accountRole.updateMany({ where: issuer, data: { endsAt: null } });
  assert.equal((await call(expiredUser, center.id, "invitations/accept", { token: mfa.token }, 403)).code, "MFA_ENROLLMENT_REQUIRED");
  assert.deepEqual((await call(expiredUser, foundation, "me")).roleCodes, ["PATIENT"]);
  await openInvitation(expiredUser, mfa.activationUrl);
  await button(expiredUser, "Usar mi cuenta existente").click();
  await button(expiredUser, "Configurar segundo factor").click();
  await expiredUser.getByLabel("Su contraseña actual").fill(actors.patient.password);
  await button(expiredUser, "Preparar inscripción").click();
  const key = await expiredUser.locator(".setup-secret").textContent();
  await expiredUser.getByLabel("Código de la aplicación").fill(await createOTP(base32.decode(key)).totp());
  await button(expiredUser, "Confirmar segundo factor").click();
  await button(expiredUser, "Volver a la invitación").click();
  await button(expiredUser, "Aceptar invitación").click();
  await expiredUser.getByRole("status").filter({ hasText: /Invitación aceptada/ }).waitFor();
  assert.deepEqual((await call(expiredUser, center.id, "me")).roleCodes, ["PROFESSIONAL"]);
  await call(owner, center.id, `accounts/${actors.patient.accountId}/revoke-membership`, {});
  await call(expiredUser, center.id, "invitations/accept", { token: mfa.token }, 400);
  assert.deepEqual((await call(expiredUser, foundation, "me")).roleCodes, ["PATIENT"]);

  const person = await prisma.person.create({ data: { centerId: center.id, displayName: "Paciente sintética Horizonte" } });
  const email = "paciente-nueva-horizonte@example.test";
  const fresh = await issue({ personId: person.id, email });
  const patient = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const password = `Syn!${randomBytes(20).toString("hex")}`;
  await openInvitation(patient, fresh.activationUrl);
  await patient.getByLabel("Nueva contraseña").fill(password);
  await patient.getByLabel("Repetir contraseña").fill(password);
  await button(patient, "Activar cuenta").click();
  await patient.getByRole("status").filter({ hasText: /Cuenta activada/ }).waitFor();
  await patient.getByRole("link", { name: "Ir a inicio de sesión" }).click();
  await patient.getByLabel("Correo sintético").fill(email);
  await patient.getByLabel("Contraseña").fill(password);
  await button(patient, "Iniciar sesión").click();
  await button(patient, "Mi cita").waitFor();
  assert.deepEqual((await call(patient, null, "me/centers")).map(item => item.id), [center.id]);
  await call(patient, foundation, "me", undefined, 403);
  assert.equal((await call(patient, center.id, "me")).personId, person.id);
  await patient.goto(`${web}/?centro=centro-sin-acceso&vista=agenda`);
  await patient.getByRole("alert").filter({ hasText: /centro solicitado no está disponible/i }).waitFor();
  assert.equal(await button(patient, "Mi cita").count(), 0);
  await button(patient, center.name).click();
  await button(patient, "Mi cita").waitFor();
  await verifyNewStaff({ browser, owner, center, issue, button, call, openInvitation });

  await button(owner, "Configurar centro").click();
  await fillIdentity("PRIVATE_PRACTICE", "Consulta Individual Sintética");
  await next();
  await next();
  await owner.getByRole("checkbox", { name: /Asumo la administración/ }).check();
  assert.equal(await owner.getByRole("checkbox", { name: /Invitar a una persona/ }).count(), 0);
  await owner.getByText(/operaciones financieras que requieren otra persona/).waitFor();
  await next();
  await button(owner, "Activar centro").click();
  await owner.getByRole("link", { name: "Ir a la agenda" }).click();
  await owner.getByRole("heading", { name: "Agenda", exact: true }).waitFor();
  assert.equal(await button(owner, "Concentración").getAttribute("aria-pressed"), "true");
  const solo = await prisma.center.findUniqueOrThrow({ where: { slug: "consulta-individual-sintetica" } });
  assert.equal((await call(owner, solo.id, "copilot/settings")).enabled, false);
  assert.equal(await prisma.centerCopilot.count({ where: { centerId: solo.id } }), 0);
  assert.equal(await prisma.centerMembership.count({ where: { centerId: solo.id } }), 1);
  assert.equal(await prisma.accountInvitation.count({ where: { centerId: solo.id } }), 0);
  for (const action of ["revoke-membership", "disable"]) {
    const denial = await call(owner, solo.id, `accounts/${actors.professionalB.accountId}/${action}`, {}, 409);
    assert.equal(denial.code, "CENTER_OWNER_TRANSFER_REQUIRED");
  }
  assert.equal(await prisma.centerMembership.count({ where: { centerId: solo.id, status: "ACTIVE" } }), 1);
  assert.deepEqual((await call(owner, solo.id, "me")).roleCodes.sort(), ["OPERATIONS_ADMIN", "PROFESSIONAL"]);
  await capture(owner, "alta-consulta-individual");

  const anotherName = "Fundación Sintética Independiente";
  const another = await call(owner, null, "center-setup", {
    ...parameters, slug: "fundacion-sintetica-independiente", kind: "FOUNDATION", name: anotherName, brandName: anotherName,
  });
  assert.equal((await prisma.center.findUniqueOrThrow({ where: { id: another.id } })).kind, "FOUNDATION");
  assert.equal(await prisma.accountRole.count({ where: { centerId: another.id } }), 1);
  assert.notEqual(another.id, foundation);

  // Simulate an unavailable local mailbox without changing any other outbox.
  const retry = { ...invitee, email: "equipo-compartido@example.test", requestId: randomUUID() };
  const saved = outbox + "-paused";
  await rename(outbox, saved);
  try {
    await writeFile(outbox, "", { flag: "wx", mode: 0o600 });
    await call(owner, center.id, "invitations", retry, 503);
  } finally {
    await unlink(outbox);
    await rename(saved, outbox);
  }
  const first = await issue(retry);
  const second = await call(owner, another.id, "invitations", retry);
  assert.notEqual(first.id, second.id);
  const [copyA, copyB] = await Promise.all([message(first.id), message(second.id)]);
  assert(copyA.token === first.token && copyA.token !== copyB.token, "Las invitaciones deben tener entregas independientes");
  assert.equal(await prisma.accountInvitation.count({ where: { requestKey: retry.requestId } }), 2);
  await call(owner, center.id, `invitations/${first.id}/revoke`, {});
  assert.equal((await prisma.accountInvitation.findUniqueOrThrow({ where: { id: second.id } })).revokedAt, null);
}
