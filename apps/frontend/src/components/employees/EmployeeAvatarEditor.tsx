import { useState, type JSX } from "react";
import type { AgentAvatarChoice } from "@shiba/shared";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { BotAvatarEditor } from "../BotAvatarEditor";
import type { CustomAgentWire } from "../CustomAgentsView";

export interface EmployeeAvatarEditorProps {
  employee: CustomAgentWire;
  workspaceId?: string;
  onSaved: (employee: CustomAgentWire) => void;
  onClose: () => void;
}

/** Saves only the avatar: it patches the employee's own saved version, so nothing else can ride along, and a version conflict is reported. */
export function EmployeeAvatarEditor({ employee, workspaceId, onSaved, onClose }: EmployeeAvatarEditorProps): JSX.Element {
  const [target, setTarget] = useState(employee);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (choice: AgentAvatarChoice) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/custom-agents/${encodeURIComponent(target.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
        body: JSON.stringify({ config: { ...target.config, avatar: choice }, expectedVersion: target.version }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; agent?: CustomAgentWire };
      if (response.status === 409) {
        const latest = await fetch(`/api/custom-agents/${encodeURIComponent(target.id)}`, { headers: teamWorkspaceHeaders(workspaceId) })
          .then((reply) => reply.json() as Promise<{ agent?: CustomAgentWire }>)
          .catch(() => ({}) as { agent?: CustomAgentWire });
        if (latest.agent) setTarget(latest.agent);
        setError(latest.agent
          ? `This employee changed since you opened it. The latest version (v${latest.agent.version}) is loaded — save again to keep your avatar and leave their changes intact.`
          : "This employee changed since you opened it. Reload the latest version, then pick the avatar again.");
        return;
      }
      if (!response.ok || !body.agent) {
        setError(body.error ?? `Could not save the avatar (${response.status}).`);
        return;
      }
      onSaved(body.agent);
      onClose();
    } catch {
      setError("Could not reach the workspace. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return <BotAvatarEditor name={target.config.name} current={target.config.avatar} busy={busy} error={error} onCancel={onClose} onSave={(choice) => void save(choice)} />;
}
