import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";

// Keep enrollment material in this isolated browser context, outside screenshots and logs.
export async function verifyNewStaff({ browser, owner, center, issue, button, call, openInvitation }) {
  const email = "profesional-nueva-horizonte@example.test";
  const displayName = "Profesional de alta sintética";
  const password = `Syn!${randomBytes(20).toString("hex")}`;
  const invite = await issue({ email, displayName, roleCode: "PROFESSIONAL" });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const signIn = async () => {
    await page.getByLabel("Correo sintético").fill(email);
    await page.getByLabel("Contraseña", { exact: true }).fill(password);
    await button(page, "Iniciar sesión").click();
  };
  const journey = page.getByRole("heading", { name: "Mi jornada", exact: true });
  const team = async () => (await call(owner, center.id, "invitations/team"))
    .members.some(member => member.person.displayName === displayName);
  try {
    await openInvitation(page, invite.activationUrl);
    await page.getByLabel("Nueva contraseña").fill(password);
    await page.getByLabel("Repetir contraseña").fill(password);
    await button(page, "Activar cuenta").click();
    await page.getByRole("status").filter({ hasText: /Cuenta activada/ }).waitFor();
    await page.getByRole("link", { name: "Ir a inicio de sesión" }).click();
    await signIn();
    await page.getByLabel("Su contraseña actual").fill(password);
    assert.equal((await call(page, center.id, "me", undefined, 403)).code, "MFA_ENROLLMENT_REQUIRED");
    await button(page, "Preparar inscripción").click();
    const secret = await page.locator(".setup-secret").textContent();
    const otp = await createOTP(base32.decode(secret)).totp();
    await page.getByLabel("Código de la aplicación").fill(otp);
    await button(page, "Confirmar segundo factor").click();
    await page.getByRole("heading", { name: "Códigos de recuperación" }).waitFor();
    const codes = await page.locator("li code").allTextContents();
    assert.equal(codes.length, 12);
    assert.equal(await journey.count(), 0);
    await button(page, "He guardado mis códigos").click();
    await journey.waitFor();
    assert.equal(await page.locator("li code").count(), 0);
    assert.deepEqual((await call(page, null, "me/centers")).map(item => item.id), [center.id]);
    const actor = await call(page, center.id, "me");
    assert.deepEqual(actor.roleCodes, ["PROFESSIONAL"]);
    assert(await team());

    for (const firstUse of [true, false]) {
      await button(page, "Cerrar sesión").click();
      await signIn();
      await button(page, "Usar un código de recuperación").click();
      await page.getByLabel("Código de recuperación", { exact: true }).fill(codes[0]);
      await button(page, "Verificar").click();
      if (firstUse) await journey.waitFor();
      else {
        await page.getByRole("alert").filter({ hasText: /código no fue aceptado/i }).waitFor();
        await call(page, center.id, "me", undefined, 401);
      }
    }
    await call(owner, center.id, `accounts/${actor.accountId}/disable`, {});
    assert.equal(await team(), false);
  } finally {
    await page.close();
  }
}
