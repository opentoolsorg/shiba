import { memo, useState } from "react";
import { avatarLook, normalizeAgentAvatar, type AgentAvatarChoice, type AgentMascotLook, type CustomAgentMascotPreset } from "@shiba/shared";
import { mascotExpression, resolveAgentLook, type AgentAvatarStatus } from "../agent-mascots";
import { employeeRole, type EmployeeRole } from "../employee-roles";
import { AgentMascot } from "./AgentMascot";
import { SHIBA_BRAND_LOOK } from "./ShibaMark";

export type { AgentAvatarStatus };

/** A dot says that something happens or waits. A quiet employee gets none, because a dot reads as "online". */
const statusColor: Partial<Record<AgentAvatarStatus, string>> = {
  working: "bg-emerald-500",
  waiting: "bg-amber-500",
  "needs-approval": "bg-amber-500",
  failed: "bg-red-500",
};

const initialsClass = "inline-flex size-full items-center justify-center rounded-full bg-slate-200 font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-100";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "")).toUpperCase();
}

/** Memoized: the menu, the lists and the chats show the same few faces many times. */
export const AgentAvatar = memo(function AgentAvatar({ id: actorId, name, size = 40, status, role, mascotPreset, look, avatar, live = true, imageSrc, decorative = false, className = "" }: {
  id: string;
  name: string;
  size?: number;
  status?: AgentAvatarStatus;
  role?: EmployeeRole;
  mascotPreset?: CustomAgentMascotPreset;
  look?: AgentMascotLook;
  /** A saved variant-and-coat or uploaded portrait; wins over the role mark. */
  avatar?: AgentAvatarChoice | null;
  /** Blink and a small gaze when motion is allowed. */
  live?: boolean;
  /** Optional uploaded portrait. A failed image falls back to initials. */
  imageSrc?: string;
  decorative?: boolean;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  // Tasks and rooms name an employee `agent:<id>`. It is the same employee, so it has the same face.
  const id = actorId.startsWith("agent:") ? actorId.slice("agent:".length) : actorId;
  const known = role ?? employeeRole(id);
  const choice = normalizeAgentAvatar(avatar);
  const resolved = avatarLook(choice) ?? (id === "shiba" && !mascotPreset && !look ? SHIBA_BRAND_LOOK : resolveAgentLook({
    id,
    role: known === "custom" ? undefined : known,
    fallbackId: id,
    preset: mascotPreset,
    look,
  }));
  const expression = mascotExpression(status, resolved.eyes);
  const portrait = choice?.kind === "upload" ? `/api/files/${choice.fileId}/download` : imageSrc;
  const showImage = Boolean(portrait) && failedSrc !== portrait;
  return (
    <span className={`agent-avatar relative inline-flex shrink-0 ${className}`} style={{ width: size, height: size }} data-status={status} data-employee-role={known}>
      {showImage ? (
        <img src={portrait} alt={decorative ? "" : name} aria-hidden={decorative || undefined} onError={() => setFailedSrc(portrait ?? null)} className="size-full rounded-full object-cover" />
      ) : portrait ? (
        decorative ? <span aria-hidden="true" className={initialsClass} style={{ fontSize: Math.max(10, size * 0.38) }}>{initials(name)}</span>
        : <span role="img" aria-label={name} className={initialsClass} style={{ fontSize: Math.max(10, size * 0.38) }}>{initials(name)}</span>
      ) : (
        <AgentMascot look={resolved} expression={expression} live={live} small={size <= 24} label={decorative ? undefined : name} />
      )}
      {status && statusColor[status] ? <span role="img" aria-label={status} className={`absolute bottom-0 right-0 size-2.5 rounded-full ring-2 ring-white dark:ring-slate-900 ${statusColor[status]} ${status === "working" ? "motion-safe:animate-pulse" : ""}`} /> : null}
    </span>
  );
});
