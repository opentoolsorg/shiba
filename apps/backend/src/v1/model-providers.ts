import { stableHash } from "@shiba/shared";
import type { agentCliCatalog } from "../harness/catalog.js";

export function modelProviders(catalog: ReturnType<typeof agentCliCatalog>, configuredModel: string | undefined) {
  const models = [...new Set(catalog.map((entry) => entry.defaultModel))].map((id) => ({
    id, name: id, provider: id.split("/")[0] ?? "unknown",
  }));
  const providers = ["openai", "anthropic", "google", "xai", "deepseek", "openrouter"].flatMap((provider) => {
    const model = models.find((entry) => entry.provider === provider);
    return model ? [{ provider, label: provider, defaultModelId: model.id }] : [];
  });
  return { modelConfigurationRevision: stableHash(models), providers, models,
    runConfig: { defaultModelId: configuredModel || catalog[0]?.defaultModel || "unconfigured",
      defaultReasoning: "off", defaultSpeed: "standard", defaultsVersion: 1, providerMappingsVersion: 1,
      modelFallbackIds: [], reasoningOptions: [], speedOptions: ["standard"] } };
}
