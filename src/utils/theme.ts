export type AppThemeMode = "system" | "light" | "dark";

function normalizeTheme(theme?: string): AppThemeMode {
  return theme === "light" || theme === "dark" ? theme : "system";
}

export function resolveTheme(theme?: string): "light" | "dark" {
  const normalized = normalizeTheme(theme);
  if (normalized !== "system") return normalized;
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function applyTheme(theme?: string): void {
  document.documentElement.dataset.theme = resolveTheme(theme);
}

export function watchSystemTheme(theme: string | undefined, onChange?: () => void): () => void {
  applyTheme(theme);
  if (normalizeTheme(theme) !== "system") return () => {};
  const media = window.matchMedia("(prefers-color-scheme: light)");
  const listener = () => {
    applyTheme("system");
    onChange?.();
  };
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

