import { useEffect, useMemo, useState, type JSX } from "react";
import { AGENT_TEMPLATES, type TeamWorkspaceRole } from "@shiba/shared";
import { AppWindow, Blocks, Bot, Brain, FileText, Plug, Search, Server, Zap } from "lucide-react";
import { AgentAvatar } from "./AgentAvatar";
import { ExtensionMcpServersView } from "./ExtensionMcpServersView";
import { FounderSkillLibrary } from "./FounderSkillLibrary";
import { MarketplaceApps, type MarketplaceConnectionsState } from "./MarketplaceApps";
import { SkillLibraryCards } from "./SkillLibraryCards";

type MarketplaceSurface = "apps" | "agents" | "skills" | "plugins" | "mcps" | "hooks" | "rules" | "memory";
const surfaces: MarketplaceSurface[] = ["apps", "agents", "skills", "plugins", "mcps", "hooks", "rules", "memory"];

function readSurface(): MarketplaceSurface {
  if (typeof window === "undefined") return "apps";
  const value = new URLSearchParams(window.location.search).get("marketplace");
  return surfaces.includes(value as MarketplaceSurface) ? value as MarketplaceSurface : "apps";
}

function navClass(active: boolean): string {
  return `flex min-h-11 w-full items-center gap-2 rounded-[var(--radius-button)] px-3 text-left text-sm transition-colors ${active ? "bg-[var(--surface-muted)] font-medium text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]"}`;
}

function SidebarLink({ active, icon: Icon, label, onClick }: { active: boolean; icon: typeof AppWindow; label: string; onClick: () => void }): JSX.Element {
  return <button type="button" aria-current={active ? "page" : undefined} onClick={onClick} className={navClass(active)}><Icon className="size-4 shrink-0" aria-hidden="true" />{label}</button>;
}

function Header({ title, subtitle, action }: { title: string; subtitle: string; action?: JSX.Element }): JSX.Element {
  return <header className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between"><div><h1 className="text-2xl font-semibold tracking-[-0.02em] text-[var(--fg)]">{title}</h1><p className="mt-1 max-w-2xl text-sm text-[var(--muted-foreground-2)]">{subtitle}</p></div>{action}</header>;
}

const secondaryButton = "inline-flex min-h-11 items-center rounded-[var(--radius-button)] border border-[var(--border-1)] px-3 text-sm font-medium text-[var(--fg)] hover:bg-[var(--surface-subtle)]";
const primaryButton = "inline-flex min-h-11 items-center rounded-[var(--radius-button)] border border-[var(--accent-border)] bg-[var(--primary)] px-3 text-sm font-semibold text-[var(--primary-text)]";

function LinkCard({ title, body, actionLabel, onOpen }: { title: string; body: string; actionLabel: string; onOpen?: () => void }): JSX.Element {
  return <section className="rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-5 shadow-[var(--sh-card)]"><h2 className="text-base font-semibold text-[var(--fg)]">{title}</h2><p className="mt-2 text-sm leading-relaxed text-[var(--muted-foreground-2)]">{body}</p>{onOpen ? <button type="button" onClick={onOpen} className={`${secondaryButton} mt-4`}>{actionLabel}</button> : null}</section>;
}

function AgentsMarketplace({ onOpenAgents, onUseTemplate }: { onOpenAgents?: () => void; onUseTemplate?: (templateId: string) => void }): JSX.Element {
  const [query, setQuery] = useState("");
  const visible = useMemo(() => AGENT_TEMPLATES.filter((template) => `${template.name} ${template.description} ${template.categories.join(" ")}`.toLowerCase().includes(query.trim().toLowerCase())), [query]);
  const groups = useMemo(() => {
    const grouped = new Map<string, typeof visible>();
    for (const template of visible) {
      const category = template.categories.find((entry) => entry !== "featured") ?? "general";
      grouped.set(category, [...(grouped.get(category) ?? []), template]);
    }
    return [...grouped.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  }, [visible]);
  return <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 lg:px-8">
    <Header title="Agents" subtitle="Employee templates that give a role a careful starting point. Templates create instructions only; tool access stays separate." action={<button type="button" onClick={onOpenAgents} className={primaryButton}>Open agent directory</button>} />
    <label className="relative block max-w-md"><span className="sr-only">Search agent templates</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted-foreground-2)]" aria-hidden="true" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search templates" className="h-11 w-full rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] pl-9 pr-3 text-sm outline-none focus:border-[var(--accent)]" /></label>
    <p className="text-xs text-[var(--muted-foreground-2)]">{visible.length} of {AGENT_TEMPLATES.length} templates</p>
    {visible.length === 0 ? <section className="rounded-[var(--radius-card)] border border-dashed border-[var(--border-1)] bg-[var(--card)] px-6 py-12 text-center"><h2 className="text-base font-semibold">No templates match your search</h2><p className="mt-2 text-sm text-[var(--muted-foreground-2)]">Try another role, skill, or category.</p></section> : groups.map(([category, rows]) => <section key={category} className="flex flex-col gap-3"><div className="flex items-baseline justify-between"><h2 className="text-base font-semibold capitalize">{category}</h2><span className="text-xs text-[var(--muted-foreground-2)]">{rows.length}</span></div><div className="grid gap-3 md:grid-cols-2">{rows.map((template) => <article key={template.id} className="flex items-center gap-3 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-[var(--sh-card)]"><AgentAvatar id={template.id} name={template.name} size={52} decorative /><div className="min-w-0 flex-1"><h3 className="truncate text-sm font-semibold">{template.name}</h3><p className="mt-1 line-clamp-2 text-xs text-[var(--muted-foreground-2)]">{template.description}</p></div><button type="button" onClick={() => onOpenAgents?.()} className={secondaryButton}>Open in Agents</button></article>)}</div></section>)}
  </div>;
}

function SkillsMarketplace({ workspaceId, actorId, workspaceRole, onOpenSkills }: { workspaceId?: string; actorId?: string | null; workspaceRole?: TeamWorkspaceRole; onOpenSkills?: () => void }): JSX.Element {
  return <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 lg:px-8">
    <Header title="Skills" subtitle="Install reusable skill templates, review founder setup templates, and manage the skills already attached to your account." action={<button type="button" onClick={onOpenSkills} className={secondaryButton}>Open skills manager</button>} />
    <p className="text-xs text-[var(--muted-foreground-2)]">Installing a skill does not grant tool access or employee permission. Scheduling and connector use remain approval-gated.</p>
    <SkillLibraryCards />
    <FounderSkillLibrary workspaceId={workspaceId} actorId={actorId ?? undefined} canManage={workspaceRole === "owner" || workspaceRole === "admin"} />
  </div>;
}

function PlannedPanel({ title, body }: { title: string; body: string }): JSX.Element {
  return <div className="mx-auto flex w-full max-w-4xl flex-col px-4 py-10 lg:px-8"><section className="rounded-[var(--radius-card)] border border-dashed border-[var(--border-1)] bg-[var(--card)] p-8 text-center shadow-[var(--sh-card)]"><Zap className="mx-auto size-8 text-[var(--muted-foreground-2)]" aria-hidden="true" /><h1 className="mt-4 text-xl font-semibold text-[var(--fg)]">{title}</h1><p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-[var(--muted-foreground-2)]">{body}</p><p className="mt-4 text-xs font-medium uppercase tracking-[0.08em] text-[var(--muted-foreground-2)]">Planned · not available</p></section></div>;
}

export function MarketplaceView({ actorId, workspaceId, workspaceRole, onNavigate, onOpenAgents, onOpenSkills }: {
  actorId?: string | null;
  workspaceId?: string;
  workspaceRole?: TeamWorkspaceRole;
  onNavigate?: (view: string) => void;
  onOpenAgents?: () => void;
  onOpenSkills?: () => void;
}): JSX.Element {
  const [surface, setSurfaceState] = useState<MarketplaceSurface>(readSurface);
  const [connectionState, setConnectionState] = useState<MarketplaceConnectionsState>({ kind: "loading" });
  const setSurface = (next: MarketplaceSurface) => {
    setSurfaceState(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("marketplace", next);
      window.history.replaceState(null, "", url);
    }
  };
  useEffect(() => {
    const sync = () => setSurfaceState(readSurface());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const go = (view: string) => onNavigate?.(view);
  const openIntegrations = (integration: string) => {
    if (typeof window !== "undefined") window.location.assign(`/settings/?tab=integrations&integration=${encodeURIComponent(integration)}`);
  };
  const nav = [
    ["apps", "Apps", AppWindow], ["agents", "Agents", Bot], ["skills", "Skills", Brain],
  ] as const;
  const pluginNav = [
    ["plugins", "Plugins", Plug], ["skills", "Skills", Brain], ["mcps", "MCPs", Server], ["hooks", "Hooks", Zap], ["rules", "Rules", FileText], ["memory", "Memory", Blocks],
  ] as const;
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:flex-row" data-testid="marketplace-view">
    <aside className="shrink-0 overflow-y-auto border-b border-[var(--border-1)] bg-[var(--panel)] p-3 md:w-64 md:border-b-0 md:border-r" aria-label="Marketplace sections">
      <nav aria-label="Marketplace" className="flex gap-1 overflow-x-auto md:block md:space-y-1 md:overflow-visible">{nav.map(([id, label, icon]) => <SidebarLink key={`market-${id}`} active={surface === id} icon={icon} label={label} onClick={() => setSurface(id)} />)}</nav>
      <section className="mt-6 hidden md:block" aria-label="Your apps"><h2 className="px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--muted-foreground-2)]">Your apps</h2>{connectionState.kind === "loading" ? <p className="px-3 py-2 text-xs text-[var(--muted-foreground-2)]">Loading connections…</p> : connectionState.kind === "error" ? <p className="px-3 py-2 text-xs text-[var(--muted-foreground-2)]">Connection state unavailable.</p> : connectionState.apps.length === 0 ? <p className="px-3 py-2 text-xs text-[var(--muted-foreground-2)]">No connected apps yet.</p> : <ul className="mt-2 space-y-1">{connectionState.apps.slice(0, 8).map((app) => <li key={app.id} className="rounded-[var(--radius-button)] px-3 py-2"><div className="truncate text-xs font-medium text-[var(--fg)]">{app.label}</div><div className="truncate text-[11px] text-[var(--muted-foreground-2)]">{app.status}</div></li>)}</ul>}</section>
      <nav aria-label="Plugins" className="mt-6 flex gap-1 overflow-x-auto md:block md:space-y-1 md:overflow-visible"><h2 className="hidden px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--muted-foreground-2)] md:block">Plugins</h2>{pluginNav.map(([id, label, icon]) => <SidebarLink key={`plugin-${id}`} active={surface === id} icon={icon} label={label} onClick={() => setSurface(id)} />)}</nav>
    </aside>
    <main className="min-w-0 flex-1 overflow-y-auto bg-[var(--bg)]">
      {surface === "apps" ? <MarketplaceApps actorId={actorId} workspaceId={workspaceId} workspaceRole={workspaceRole} onAddCustom={() => setSurface("mcps")} onConnectionsChange={setConnectionState} /> : null}
      {surface === "agents" ? <AgentsMarketplace onOpenAgents={onOpenAgents} /> : null}
      {surface === "skills" ? <SkillsMarketplace workspaceId={workspaceId} actorId={actorId ?? undefined} workspaceRole={workspaceRole} onOpenSkills={onOpenSkills} /> : null}
      {surface === "plugins" ? <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-6 lg:px-8"><Header title="Plugins" subtitle="Static employee bundle plugins are imported through the existing extensions surface. Shiba does not execute arbitrary plugin runtime code." /><LinkCard title="Employee bundle plugins" body="Import and review a declarative employee bundle manifest. Skills are created as drafts, instructions require review, and connector recommendations do not create connections or grants." actionLabel="Open plugin import" onOpen={() => openIntegrations("plugins")} /></div> : null}
      {surface === "mcps" ? <ExtensionMcpServersView scope={workspaceId ? "workspace" : "personal"} /> : null}
      {surface === "hooks" ? <PlannedPanel title="Hooks are planned" body="Shiba does not currently run plugin hooks, package lifecycle scripts, or third-party event handlers. This space is reserved for a future reviewed hook system; nothing here is installed or executable today." /> : null}
      {surface === "rules" ? <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-6 lg:px-8"><Header title="Rules" subtitle="Rules and permissions currently live in employee access and tool policy surfaces. There is no separate rules package runtime." /><LinkCard title="Employee tool policy" body="Review the exact app and MCP capabilities granted to each employee. A connected account is only a resource; it is not permission for an employee to act." actionLabel="Open tool policy" onOpen={() => go("employee-tools")} /><LinkCard title="Employee access" body="Workspace membership and employee access settings control who can use or manage a bot. Review those grants separately from connector sign-in." actionLabel="Open employee access" onOpen={() => go("custom-agents")} /></div> : null}
      {surface === "memory" ? <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-6 lg:px-8"><Header title="Memory" subtitle="Shiba includes its own reviewed memory surfaces. There is no third-party memory plugin runtime yet." /><LinkCard title="Workspace memory" body="Open notes, files, spaces, projects, and saved skills. Memory access follows the existing employee and workspace permissions; installing a plugin cannot bypass them." actionLabel="Open Memory" onOpen={() => go("memory")} /></div> : null}
    </main>
  </div>;
}
