import type { JSX } from "react";
import type { EmployeeProfile } from "../../collaboration-client";
import { employeeRole } from "../../employee-roles";
import { AgentAvatar } from "../AgentAvatar";

export function EmployeeAvatar({ actorId, label, profile, size }: { actorId: string; label: string; profile?: EmployeeProfile; size: number }): JSX.Element {
  const employeeId = actorId.startsWith("agent:") ? actorId.slice("agent:".length) : actorId;
  return <AgentAvatar id={employeeId} name={label} size={size} live={false} decorative role={profile ? employeeRole(profile.slug, profile.config.roleTemplateId) : undefined} mascotPreset={profile?.config.mascotPreset} look={profile?.config.look} avatar={profile?.config.avatar} />;
}
