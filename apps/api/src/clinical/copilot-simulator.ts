export const copilotTasks = ["prepare", "organize", "review", "question"] as const;
export type CopilotTask = (typeof copilotTasks)[number];

const agreement = /^(?:acuerd[ao]n?|acuerdos|acord(?:ó|aron)|se acuerda|se acordó|se compromete)(?:\s|:)(?=.*[\p{L}\p{N}])/iu;
const reported = /^(?:refiere|relata|menciona|comenta|indica|expresa|dice|señala)(?:\s|:)(?=.*[\p{L}\p{N}])/iu;
const formalHeading = /^(?:#{1,6}\s+\S.*|(?:lo referido|acuerdos?|intervención|próxima cita|observaciones):)$/iu;
const noEvidence = "El dato no consta en el fragmento confirmado.";

function parts(fragment: string) {
  const sentences: { quote: string; line: number }[] = [];
  fragment.split("\n").forEach((line, index) => {
    let start = 0;
    // Preserve decimals and common Spanish abbreviations in the original quote.
    for (const boundary of line.matchAll(/[.!?]+(?=\s|$)/gu)) {
      const end = boundary.index + boundary[0].length;
      const quote = line.slice(start, end).trim();
      if (/(?:^|\s)(?:dra?|sra?|srta|lic|prof|psic|ing|pág)\.$/iu.test(quote) ||
          /(?:^|\s)[ap]\.$/iu.test(quote) && /^\s+(?:m|ej)\./iu.test(line.slice(end)) ||
          /(?:^|\s)(?:[ap]\.\s*m|p\.\s*ej)\.$/iu.test(quote) && /^\s+\p{Ll}/u.test(line.slice(end))) continue;
      if (quote) sentences.push({ quote, line: index + 1 });
      start = end;
    }
    const tail = line.slice(start).trim();
    if (tail) sentences.push({ quote: tail, line: index + 1 });
  });
  return sentences;
}

export function simulateCopilot(task: CopilotTask, fragment: string, question: string) {
  const sentences = parts(fragment);
  const agreements = sentences.filter(item => agreement.test(item.quote));
  if (task === "prepare") {
    return agreements.length ? agreements.map(item => `Línea ${item.line} · ${item.quote}`).join("\n") : noEvidence;
  }
  if (task === "organize") {
    const statements = sentences.filter(item => reported.test(item.quote));
    return ["Lo referido", ...statements.map(item => item.quote), "", "Acuerdo", ...agreements.map(item => item.quote)].join("\n");
  }
  if (task === "review") {
    const findings: string[] = [];
    const lines = fragment.split("\n").map(line => line.trim());
    lines.forEach((line, index) => {
      if (!formalHeading.test(line)) return;
      const following = lines.slice(index + 1).find(Boolean);
      if (!following || formalHeading.test(following)) findings.push(`Línea ${index + 1} · Encabezado vacío «${line}».`);
    });
    const seen = new Map<string, number>();
    for (const { quote, line } of sentences) {
      const key = quote.toLocaleLowerCase("es").replace(/\s+/gu, " ");
      const first = seen.get(key);
      if (first !== undefined) findings.push(first === line
        ? `Línea ${line} · Frase repetida «${quote}».`
        : `Líneas ${first} y ${line} · Frase repetida «${quote}».`);
      else seen.set(key, line);
    }
    return findings.join("\n") || "No se detectaron encabezados vacíos ni frases idénticas en este fragmento.";
  }
  if (/diagn[oó]stic|tratamiento|medicaci[oó]n|medicamento|recomiend|recomenda|consejo|deber[ií]a/iu.test(question)) return noEvidence;
  const exact = question.match(/[«“"]([^»”"]+)[»”"]/u)?.[1]?.trim();
  const match = exact ? sentences.find(item => item.quote.includes(exact))
    : /^¿?qu[eé]\s+(?:se\s+)?(?:acord[oó]|acordaron|acordamos|acuerdan)\??$/iu.test(question) ? agreements[0]
    : /^¿?qu[eé]\s+(?:refiere|refiri[oó]|relata|relat[oó]|mencion[oó])\??$/iu.test(question)
      ? sentences.find(item => reported.test(item.quote)) : undefined;
  return match ? `Línea ${match.line} · «${match.quote}»` : noEvidence;
}
