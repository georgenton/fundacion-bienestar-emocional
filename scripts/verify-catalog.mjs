import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const services = "agenda/catalog/services";
const publication = "agenda/catalog/publication";

function offer(site, account, priceMinor) {
  return {
    id: site.service.id, name: site.service.name, durationMinutes: 40, marginMinutes: 10,
    modalities: ["ONLINE"], enabled: true, offer: {
      description: "Sesión de ensayo", published: true, amountMinor: 2000,
      team: [{ professionalId: account.accountId, priceMinor }],
    },
  };
}

export async function verifyPublicPricing({ a, b, shared, admin, accounting, clinician, exclusive, desk, api, call }) {
  const site = a.centerId;
  const input = offer(a, shared, 1735);
  await call(accounting, site, "agenda/catalog", undefined, 403);
  await call(clinician, site, services, input, 403);
  await call(desk, site, publication, { published: true }, 403);
  await call(desk, site, services, input, 403);
  await call(admin, site, services, { ...input, centerId: b.centerId }, 400);
  await call(admin, site, services, { ...input, id: b.service.id }, 404);
  await call(exclusive, b.centerId, "agenda/catalog", undefined, 403);
  await call(exclusive, b.centerId, services, offer(b, shared, 1700), 403);
  const other = await call(admin, b.centerId, "agenda/catalog");
  assert(!other.services.some(service => service.id === a.service.id));
  const before = await call(admin, site, "agenda/catalog");
  for (const amountMinor of [-1, 2.5, "20", 100_000_001]) {
    await call(admin, site, services, { ...input, offer: { ...input.offer, amountMinor } }, 400);
  }
  await call(admin, site, services, { ...input, durationMinutes: 0 }, 400);
  for (const quota of [{ period: "DAY", count: 0 }, { period: "YEAR", count: 1 }, { period: "MONTH", count: 21 }]) {
    await call(admin, site, services, { ...input, offer: { ...input.offer, quota } }, 400);
  }
  await call(admin, site, services, { ...input, offer: { ...input.offer, team: [] } }, 400);
  // Force a failure after updating the parent and inserting a tariff. Both must roll back.
  const wrongTeam = [{ professionalId: exclusive.accountId, priceMinor: null }];
  await call(admin, b.centerId, services, { ...offer(b, shared, 1500), name: "Cambio inválido",
    offer: { ...input.offer, amountMinor: 999, team: wrongTeam } }, 400);
  assert.deepEqual((await call(admin, b.centerId, "agenda/catalog")).services, other.services);
  assert.deepEqual((await call(admin, site, "agenda/catalog")).services, before.services);
  await call(admin, site, services, input);

  await call(desk, site, "agenda/catalog/eligibility",
    { serviceId: input.id, professionalId: shared.accountId, enabled: false }, 403);
  await call(admin, null, "public/catalog/fundacion", undefined, 404);
  await call(admin, site, publication, { published: true });
  const response = await fetch(api + "/api/public/catalog/fundacion", { headers: { "X-FBE-Center": b.centerId } });
  assert.equal(response.status, 200);
  const { services: list, ...brand } = await response.json();
  assert.deepEqual(Object.keys(brand).sort(), ["color", "name"]);
  const local = before.professionals.find(person => person.id === shared.accountId);
  assert.deepEqual(list, [{
    name: input.name, durationMinutes: 40, modalities: ["ONLINE"], publicDescription: input.offer.description,
    amountMinor: 2000, currency: "USD", professionals: [{ name: local.person.displayName, amountMinor: 1735 }],
  }]);
  await call(admin, b.centerId, "public/catalog/horizonte-ensayo", undefined, 404);
  await call(admin, null, "public/catalog/centro-inexistente", undefined, 404);
}

export async function verifyCatalogEditor({ a, b, shared, admin, browser, web, api, call, button, evidence, prisma }) {
  const input = offer(a, shared, 4200);
  const read = () => call(admin, null, "public/catalog/fundacion");
  await call(admin, a.centerId, "agenda/catalog/services", { ...input, offer: { ...input.offer, published: false } });
  assert.deepEqual((await read()).services, []);
  const snapshot = await prisma.appointment.findUniqueOrThrow({ where: { id: a.booking.id } });
  assert.equal(snapshot.amountMinor, 1735);
  assert.equal(snapshot.durationMinutes, 40);
  await call(admin, a.centerId, services, { ...input, durationMinutes: 55 });
  assert.equal((await read()).services[0].professionals[0].amountMinor, 4200);
  assert.deepEqual(await prisma.appointment.findUniqueOrThrow({ where: { id: a.booking.id } }), snapshot);
  await call(admin, a.centerId, services, { ...input, enabled: false, offer: { ...input.offer, published: false } });
  assert.deepEqual((await read()).services, []);
  assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: a.booking.id } })).amountMinor, 1735);
  await call(admin, a.centerId, services, { ...input, offer: { ...input.offer, published: false } });
  await call(admin, a.centerId, publication, { published: false });
  await call(admin, null, "public/catalog/fundacion", undefined, 404);
  await call(admin, b.centerId, services, offer(b, shared, 1900));
  await call(admin, b.centerId, publication, { published: true });

  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8500);
  const publicUrl = web + "/servicios/fundacion";
  await page.goto(web + "/servicios/horizonte-ensayo");
  await button(page, "Ver profesionales y precios").click();
  assert(await page.getByRole("radio").isChecked());
  assert.equal((await page.locator(".effective-price strong").innerText()), await page.locator(".catalog-options strong").innerText());
  await page.goto(publicUrl);
  await page.locator("main").getByRole("alert").waitFor();
  await admin.goto(web + "/?centro=fundacion");
  await button(admin, "Configuración").click();
  await admin.getByRole("heading", { name: "Servicios", exact: true }).waitFor();
  await button(admin, "Publicar catálogo").click();
  await button(admin, "Retirar catálogo").waitFor();
  await button(page, "Reintentar").click();
  await page.getByText("Por ahora no hay servicios publicados.").waitFor();

  const name = "Consulta individual de ensayo";
  await admin.getByLabel("Buscar servicio").fill("sin-coincidencias-en-el-ensayo");
  await admin.getByRole("button", { name: "Limpiar búsqueda" }).click();
  await admin.getByRole("table").waitFor();
  if (evidence) {
    await admin.screenshot({ path: resolve(evidence, "catalogo-listado.png"), fullPage: true,
      mask: [admin.locator(".session"), admin.locator(".center-selector")] });
  }
  await button(admin, "+ Nuevo servicio").click();
  await admin.getByLabel("Nombre del servicio").fill(name);
  await admin.getByLabel("Descripción pública").fill("Prueba");
  admin.once("dialog", dialog => dialog.dismiss());
  await button(admin, "← Regresar").click();
  assert.equal(await admin.getByLabel("Nombre del servicio").inputValue(), name);
  await admin.getByLabel("Descripción pública").fill("Sesión individual en consultorio. Ejemplo ficticio.");
  await admin.getByLabel("Precio por sesión (USD)").fill("32,50");
  await button(admin, "1 h").click();
  await admin.getByLabel("Por semana", { exact: true }).check();
  await button(admin, "Aumentar cantidad").click();
  await admin.getByLabel("Visible en el catálogo público").check();
  const save = button(admin, "Guardar servicio");
  await save.click();
  await admin.getByRole("alert").filter({ hasText: /profesional/i }).waitFor();
  const team = admin.locator('input[name="team"][value="' + shared.accountId + '"]');
  await team.check();
  const price = admin.locator('input[name="price-' + shared.accountId + '"]');
  const member = team.locator("..").locator("..");
  await member.getByRole("checkbox", { name: /Precio diferente/ }).check();
  await price.fill("26.25");
  await team.uncheck();
  assert.equal(await price.count(), 0);
  await team.check();
  await price.fill("26.25");
  const second = admin.locator('input[name="team"]:not([value="' + shared.accountId + '"])').first();
  await second.check();

  // Drop the first successful response. The retry must not duplicate the service.
  const url = api + "/api/" + services;
  await admin.route(url, async route => {
    if (route.request().method() !== "POST") return route.continue();
    const result = await route.fetch();
    assert.equal(result.status(), 201);
    await route.abort();
  }, { times: 1 });
  await save.click();
  await admin.locator("form").getByRole("alert").waitFor();
  await save.click();
  await admin.getByText(/ya se guardó|ya fue guardado|ya está guardado/).waitFor();
  const persisted = (await call(admin, a.centerId, "agenda/catalog")).services.filter(service => service.name === name);
  assert.equal(persisted.length, 1);
  const [service] = persisted;
  assert.equal(service.currentPrice, 3250);
  assert.equal(service.quotaPeriod, "WEEK");
  assert.equal(service.quotaCount, 2);
  assert.equal(service.tariffs.length, 1);
  await admin.goto(web + "/?centro=fundacion");
  await button(admin, "Casos").waitFor();
  await button(admin, "Configuración").click();
  await admin.getByLabel("Buscar servicio").fill("individual");
  await admin.getByRole("cell", { name: "1 hora", exact: true }).waitFor();
  await admin.getByRole("table").getByText("Visible", { exact: true }).waitFor();
  await button(admin, "Editar " + name).click();
  assert(await admin.getByLabel("Por semana", { exact: true }).isChecked());
  assert.equal(await admin.getByLabel("Cantidad de citas").inputValue(), "2");
  assert.equal(await price.inputValue(), "26.25");
  const description = "Atención individual ficticia. Durante la sesión se revisan objetivos y se definen actividades para la próxima consulta. Texto actualizado.";
  await admin.getByLabel("Descripción pública").fill(description);
  await save.focus();
  await admin.keyboard.press("Enter");
  await admin.getByText("Servicio guardado.", { exact: true }).waitFor();
  assert.equal((await read()).services[0].publicDescription, description);
  const [visible] = (await read()).services;
  assert.deepEqual(visible.professionals.map(person => person.amountMinor).sort(), [2625, 3250]);
  assert.equal(visible.durationMinutes, 60);

  async function capture(tab, file, width) {
    await tab.setViewportSize({ width, height: width < 500 ? 844 : 960 });
    await tab.evaluate(() => document.fonts.ready);
    assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), file);
    if (!evidence) return;
    await mkdir(evidence, { recursive: true, mode: 0o700 });
    await tab.screenshot({ path: resolve(evidence, file + ".png"), fullPage: true,
      mask: tab === admin ? [tab.locator(".session"), tab.locator(".center-selector")] : [] });
  }
  await capture(admin, "catalogo-editor", 1440);
  await capture(admin, "catalogo-editor-movil", 390);
  await admin.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await page.getByRole("heading", { name }).waitFor();
  await page.locator("summary").focus();
  await page.keyboard.press("Enter");
  await page.locator("details").getByText(/Texto actualizado/).last().waitFor();
  assert(await page.locator(".catalog-identity img").evaluate(image => image.naturalWidth > 0));
  assert(await page.evaluate(() => Array.from(document.fonts).some(face => face.status === "loaded" && face.family.includes("Atkinson"))));
  await capture(page, "catalogo-servicios", 1440);
  await capture(page, "catalogo-390", 390);
  await button(page, "Concentración").click();
  await capture(page, "catalogo-320", 320);
  await button(page, "Energía").click();
  await button(page, "Ver profesionales y precios").focus();
  await page.keyboard.press("Enter");
  await page.getByText(/26[.,]25/).waitFor();
  const choice = page.getByRole("radio").filter({ visible: true }).first();
  await choice.focus();
  await page.keyboard.press("Space");
  assert(await choice.isChecked());
  assert.equal(await page.locator(".effective-price strong").innerText(), await choice.locator("..").locator("strong").innerText());
  await capture(page, "catalogo-precios", 390);
  await button(page, "Volver a servicios").click();
  await page.getByRole("heading", { name }).waitFor();
  await admin.getByLabel("Visible en el catálogo público").uncheck();
  const hidden = admin.waitForResponse(r => r.url() === url && r.request().method() === "POST");
  await save.click();
  assert.equal((await hidden).status(), 201);
  await admin.getByText("Servicio guardado.", { exact: true }).waitFor();
  assert.deepEqual((await read()).services, []);
  await page.reload();
  await page.getByText("Por ahora no hay servicios publicados.").waitFor();
  await page.close();
}
