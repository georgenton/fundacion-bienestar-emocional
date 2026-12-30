import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdir } from "node:fs/promises";

const themes = [
  ["institucional", "Institucional"], ["concentracion", "Concentración"], ["energia", "Energía"],
];

export async function clinicalView(page, scene, selector, matrix = false) {
  const region = page.locator(selector).first();
  await region.waitFor();
  const viewport = page.viewportSize();
  const evidence = process.env.FBE_B4_EVIDENCE_DIR;
  if (evidence) await mkdir(evidence, { recursive: true });
  const current = await page.locator("[data-theme]").first().getAttribute("data-theme");
  const select = async ([id, title]) => {
    await page.getByRole("button", { name: title, exact: true }).click();
    await page.locator(`[data-theme="${id}"]`).first().waitFor();
  };
  for (const [id, title] of matrix ? themes : themes.filter(([key]) => key === current)) {
    if (matrix) await select([id, title]);
    for (const width of matrix ? [1440, 390, 320] : [viewport.width]) {
      if (matrix) await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await region.scrollIntoViewIfNeeded();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${scene} · ${id} · ${width}`);
      assert(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1), `Contenido · ${scene} · ${id} · ${width}`);
      if (evidence) await page.screenshot({ path: join(evidence, `b4-${scene}-${id}-${width}.png`), fullPage: true });
    }
  }
  if (matrix) {
    await page.setViewportSize(viewport);
    await select(themes.find(([id]) => id === current));
  }
}
