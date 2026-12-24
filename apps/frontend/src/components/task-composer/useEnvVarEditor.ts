import { useState } from "react";
import type { ComposerDraft } from "../../state/composer-draft";

export function useEnvVarEditor(envVars: ComposerDraft["envVars"], onDraftChange: (patch: Partial<ComposerDraft>) => void) {
  const [draftName, setDraftName] = useState("");
  const [draftValue, setDraftValue] = useState("");

  const handleAddEnvVar = () => {
    if (!draftName.trim() && !draftValue) return;
    const next = [...envVars, { name: draftName.trim(), value: draftValue }];
    onDraftChange({ envVars: next });
    setDraftName("");
    setDraftValue("");
  };

  const handleUpdateEnvVar = (index: number, field: "name" | "value", val: string) => {
    const target = envVars[index];
    if (!target) return;
    const next = [...envVars];
    next[index] = {
      name: field === "name" ? val : target.name,
      value: field === "value" ? val : target.value,
    };
    onDraftChange({ envVars: next });
  };

  const handleRemoveEnvVar = (index: number) => {
    const next = envVars.filter((_, i) => i !== index);
    onDraftChange({ envVars: next });
  };

  return { draftName, setDraftName, draftValue, setDraftValue, handleAddEnvVar, handleUpdateEnvVar, handleRemoveEnvVar };
}
