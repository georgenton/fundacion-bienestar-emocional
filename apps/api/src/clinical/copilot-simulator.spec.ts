import { describe, expect, it } from "vitest";
import { simulateCopilot } from "./copilot-simulator.js";

describe("copilot source fidelity", () => {
  it("keeps decimals, abbreviated titles and times intact across tasks", () => {
    const agreement = "Acuerdan caminar 1.5 km con el Dr. Pérez a las 9 a. m. el martes.";
    const report = "Refiere que hablará con la Sra. Díaz.";
    const source = "Observaciones:\n" + agreement + " " + report;
    expect(simulateCopilot("prepare", source, "")).toBe("Línea 2 · " + agreement);
    expect(simulateCopilot("question", source, "¿Qué acordaron?")).toBe("Línea 2 · «" + agreement + "»");
    expect(simulateCopilot("organize", source, "")).toBe("Lo referido\n" + report + "\n\nAcuerdo\n" + agreement);
  });

  it("flags an empty heading without quoting it as an agreement", () => {
    const source = "Acuerdo:\n\nObservaciones:\nRefiere estar bien.";
    expect(simulateCopilot("review", source, "")).toContain("Línea 1 · Encabezado vacío");
    expect(simulateCopilot("prepare", source, "")).toBe("El dato no consta en el fragmento confirmado.");
    expect(simulateCopilot("organize", source, "")).toBe("Lo referido\nRefiere estar bien.\n\nAcuerdo");
  });

  it("does not flag a shared decimal prefix as a repeated sentence", () => {
    expect(simulateCopilot("review", "Refiere 1.3 km.\nRefiere 1.7 km.", "")).toBe(
      "No se detectaron encabezados vacíos ni frases idénticas en este fragmento.");
  });
});
