import { readSettingsJson, SettingsReadError, useSettingsRead } from "./components/settings/settings-read";

export const COMPANY_BRAIN_SETTINGS_ENDPOINT = "/api/brain/settings";
export const OFFLINE_TEXT = "Could not reach Shiba. Check your connection, then try again.";

export interface CompanyBrainSettingsResponse {
  enabled: boolean;
  canEdit: boolean;
}

/** Null when the deployment has the brain off: the route answers 404 and the card stays hidden. */
export async function readBrainSettings(workspaceId: string | undefined, signal: AbortSignal): Promise<CompanyBrainSettingsResponse | null> {
  try {
    const body = (await readSettingsJson(COMPANY_BRAIN_SETTINGS_ENDPOINT, workspaceId, signal)) as Partial<CompanyBrainSettingsResponse>;
    if (typeof body.enabled !== "boolean" || typeof body.canEdit !== "boolean") throw new SettingsReadError("Company brain settings are unavailable.", 502);
    return { enabled: body.enabled, canEdit: body.canEdit };
  } catch (error) {
    if (error instanceof SettingsReadError && error.status === 404) return null;
    // 503 here is a passing read failure, and a thrown fetch means no connection: both get a
    // Retry button (status 0), not the "unavailable" state that has none.
    if (error instanceof SettingsReadError && error.status === 503) throw new SettingsReadError("The setting could not be read right now.", 0);
    if (error instanceof TypeError) throw new SettingsReadError(OFFLINE_TEXT, 0);
    throw error;
  }
}

/** Whether a team's menu offers Company brain. False while unknown and where the deployment has the brain off. */
export function useCompanyBrainAvailable(workspaceId: string): boolean {
  const { state } = useSettingsRead(
    async (signal) => (workspaceId ? readBrainSettings(workspaceId, signal) : null),
    `brain-menu:${workspaceId}`,
  );
  // A failed read is not proof that the brain is off, so the link stays and the page says what is wrong.
  return state.kind === "error" || (state.kind === "data" && state.data !== null);
}
