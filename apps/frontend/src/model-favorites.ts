const modelFavoritesKey = (actor: string) => `shiba:model-favorites:v1:${encodeURIComponent(actor)}`;

export function readModelFavorites(actor: string): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(modelFavoritesKey(actor)) ?? "[]");
    return Array.isArray(data) ? [...new Set(data.filter((id): id is string => typeof id === "string" && id.trim() !== ""))] : [];
  } catch {
    return [];
  }
}

export function writeModelFavorites(actor: string, ids: readonly string[]): void {
  try {
    localStorage.setItem(modelFavoritesKey(actor), JSON.stringify(ids));
  } catch {}
}
