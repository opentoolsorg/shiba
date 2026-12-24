export function formatEffort(level: string): string {
  return level ? level.charAt(0).toUpperCase() + level.slice(1) : "";
}

/** owner/repo from a GitHub URL; falls back to the trimmed raw value. */
export function repoSlugOf(repoUrl: string): string {
  const clean = repoUrl
    .trim()
    .replace(/\/git$/, "")
    .replace(/\.git$/, "");
  const parts = clean.split("/").filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join("/") : clean;
}

/** provider/model → the model tail shown on the pill (provider stays visible in the menu). */
export function modelTail(model: string): string {
  const slash = model.indexOf("/");
  return slash > 0 ? model.slice(slash + 1) : model;
}
