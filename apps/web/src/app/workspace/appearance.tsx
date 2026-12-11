"use client";

import { useState } from "react";

export const foundationName = "Fundación para el Bienestar Emocional";

export function centerMark(name: string) {
  if (name === foundationName) return "FBE";
  return name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase();
}

const themes = [
  ["institucional", "Institucional"],
  ["concentracion", "Concentración"],
  ["energia", "Energía"],
] as const;
type Theme = (typeof themes)[number][0];

export function useAppearance(accountId: string) {
  const preference = `fbe-appearance-v1:${accountId}`;
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const stored = localStorage.getItem(preference);
      return themes.find(([id]) => id === stored)?.[0] ?? "institucional";
    } catch { return "institucional"; }
  });

  function chooseTheme(id: Theme) {
    setTheme(id);
    try { localStorage.setItem(preference, id); } catch { /* Keep the in-memory preference. */ }
  }

  return { theme, chooseTheme };
}

export function AppearanceChoices({ theme, chooseTheme, className }: ReturnType<typeof useAppearance> & { className: string }) {
  return <div className={className} role="group" aria-label="Tema de apariencia">
    {themes.map(([id, title]) => <button key={id} type="button" onClick={() => chooseTheme(id)} aria-pressed={theme === id}>
      {title}
    </button>)}
  </div>;
}
