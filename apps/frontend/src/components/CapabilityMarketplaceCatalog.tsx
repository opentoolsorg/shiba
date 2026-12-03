import { AGENT_TEMPLATES, CURATED_MCP_VENDORS, INTEGRATION_CATALOG } from "@shiba/shared";
import {
  ArrowLeft,
  BarChart3,
  Blocks,
  Bot,
  Box,
  Brain,
  ChevronDown,
  ChevronRight,
  Eye,
  FileText,
  type LucideIcon,
  MessagesSquare,
  Plus,
  Search,
  Server,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import { type JSX, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { teamWorkspaceHeaders } from "../team-workspaces-client";
import { IntegrationLogo } from "./IntegrationLogo";

type MarketplaceLogo = { kind: "icon"; icon: LucideIcon } | { kind: "node"; node: ReactNode };

export interface MarketplaceEntry {
  id: string;
  name: string;
  description: string;
  logo: MarketplaceLogo;
  status?: string;
  added?: boolean;
  onOpen: () => void;
  onAdd?: () => void;
  busy?: boolean;
}

interface MarketplaceSection {
  id: string;
  title: string;
  entries: MarketplaceEntry[];
}

interface LibrarySkillRow {
  slug: string;
  name: string;
  summary: string;
  installed?: boolean;
  installedStatus?: string;
  updateAvailable?: boolean;
}

const TEMPLATE_ICONS: Record<string, LucideIcon> = {
  "coding-coworker": Wrench,
  "slack-digester": MessagesSquare,
  "pr-reviewer": Eye,
  "standup-summarizer": FileText,
  "product-spec-writer": FileText,
  "sales-report": BarChart3,
  "prototype-builder": Blocks,
  "competitor-watch": Search,
  "support-triage": Wrench,
  "slack-coworker": MessagesSquare,
  "roster-manager": Brain,
  "reason-engineering-lead": Bot,
};

export interface CapabilityMarketplaceCatalogProps {
  workspaceId?: string;
  scopeLabel: "Personal" | "Workspace";
  onOpenAgents?: () => void;
  onOpenSkills?: () => void;
  onOpenMcp?: () => void;
  onOpenConnectors?: () => void;
  onOpenMemory?: () => void;
  onImportPlugin?: () => void;
}

function LogoTile({ name, logo }: { name: string; logo: MarketplaceLogo }): JSX.Element {
  if (logo.kind === "node") {
    return (
      <span className="inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-[var(--border-1)] bg-[var(--card)]">
        {logo.node}
      </span>
    );
  }
  const Icon = logo.icon;
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-[var(--panel)] text-[var(--fg)]"
    >
      <Icon className="size-[18px]" strokeWidth={1.6} />
    </span>
  );
}

function MarketplaceRow({
  entry,
  onSelect,
}: {
  entry: MarketplaceEntry;
  onSelect: (entry: MarketplaceEntry) => void;
}): JSX.Element {
  return (
    <div
      className="relative flex min-w-0 items-center rounded-xl transition-colors hover:bg-[var(--panel)]"
      data-testid={`marketplace-row-${entry.id}`}
    >
      <button
        type="button"
        onClick={() => onSelect(entry)}
        className="flex min-w-0 flex-1 items-center gap-3.5 rounded-xl py-2.5 pl-2.5 pr-14 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] max-md:pl-1.5"
      >
        <LogoTile name={entry.name} logo={entry.logo} />
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-sm font-medium leading-5 text-[var(--fg)]">
              {entry.name}
            </span>
            {entry.status ? (
              <span className="shrink-0 text-xs text-[var(--muted-foreground-2)]">
                {entry.status}
              </span>
            ) : null}
          </span>
          <span className="truncate text-[13px] leading-[18px] text-[var(--muted-foreground-2)]">
            {entry.description}
          </span>
        </span>
      </button>
      {entry.onAdd && (!entry.added || entry.status === "Update") ? (
        <button
          type="button"
          aria-label={`Add ${entry.name}`}
          disabled={entry.busy}
          onClick={entry.onAdd}
          className="absolute right-1 inline-flex size-11 items-center justify-center rounded-md text-[var(--muted-foreground-2)] hover:bg-[var(--card-hover)] hover:text-[var(--fg)] disabled:opacity-50"
        >
          {entry.busy ? (
            <span
              className="size-3 animate-spin rounded-full border border-current border-t-transparent"
              aria-hidden="true"
            />
          ) : (
            <Plus className="size-[17px]" aria-hidden="true" />
          )}
        </button>
      ) : (
        <ChevronRight
          className="pointer-events-none absolute right-3 size-4 text-[var(--muted-foreground-3)]"
          aria-hidden="true"
        />
      )}
    </div>
  );
}

function MarketplaceGrid({
  entries,
  onSelect,
}: {
  entries: MarketplaceEntry[];
  onSelect: (entry: MarketplaceEntry) => void;
}): JSX.Element {
  return (
    <div className="grid grid-cols-2 gap-x-7 gap-y-0.5 max-md:grid-cols-1">
      {entries.map((entry) => (
        <MarketplaceRow key={entry.id} entry={entry} onSelect={onSelect} />
      ))}
    </div>
  );
}

function SectionView({
  title,
  count,
  onOpen,
  children,
}: {
  title: string;
  count?: number;
  onOpen?: () => void;
  children: ReactNode;
}): JSX.Element {
  const heading = (
    <h2 className="text-base font-semibold tracking-[-0.01em] text-[var(--fg)]">{title}</h2>
  );
  return (
    <section className="pt-[22px]">
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="mb-2 -ml-2 flex h-8 items-center gap-1 rounded-lg px-2 text-[var(--fg)] hover:bg-[var(--panel)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        >
          {heading}
          <ChevronRight className="size-4 text-[var(--muted-foreground-2)]" aria-hidden="true" />
        </button>
      ) : (
        <div className="mb-2 flex h-8 items-center gap-2">
          {heading}
          {count !== undefined ? (
            <span className="text-[13px] text-[var(--muted-foreground-3)]">{count}</span>
          ) : null}
        </div>
      )}
      {children}
    </section>
  );
}

function matches(query: string, entry: MarketplaceEntry): boolean {
  return `${entry.name} ${entry.description} ${entry.status ?? ""}`.toLowerCase().includes(query);
}

function detailFor(entry: MarketplaceEntry): {
  title: string;
  steps: string[];
  action: string;
  caution: string;
} {
  if (entry.id.startsWith("template-"))
    return {
      title: "Hire this employee safely",
      steps: [
        "Review the role brief and instructions.",
        "Create the employee configuration in Agents.",
        "Connect only the tools it needs.",
        "Approve its first run before execution.",
      ],
      action: "Open agent setup",
      caution:
        "Hiring creates configuration only. It does not connect accounts, grant tools, or start work.",
    };
  if (entry.id.startsWith("plugin-"))
    return {
      title: "Import a static package",
      steps: [
        "Paste declarative manifest metadata.",
        "Review the translated employee bundle.",
        "Import it as an archived draft.",
        "Review and activate only the instructions you trust.",
      ],
      action: "Open package import",
      caution: "Package code, hooks, installers, secrets and stdio servers never run.",
    };
  if (entry.id.startsWith("skill-"))
    return {
      title: entry.added ? "Manage this skill" : "Install this skill",
      steps: [
        "Install it as a draft.",
        "Read the exact instructions.",
        "Mark the version reviewed.",
        "Activate it, then attach it to a task before approval.",
      ],
      action: entry.status === "Update" ? "Review update" : entry.added ? "Open Skills" : "Install draft",
      caution:
        "A skill guides work. It does not connect accounts, install tools, or approve actions.",
    };
  if (entry.id.startsWith("mcp-"))
    return {
      title: "Connect this MCP server",
      steps: [
        "Create or select the server connection.",
        "Authenticate with the vendor.",
        "Review discovered tools and schema changes.",
        "Grant only chosen employees access.",
        "Approve mutating calls with exact arguments.",
      ],
      action: "Open MCP setup",
      caution:
        "A vendor preset is not live compatibility verification, and connecting it grants no employee access by itself.",
    };
  if (entry.id.startsWith("connector-"))
    return {
      title:
        entry.status === "Reference"
          ? "Review this reference integration"
          : "Set up this connector",
      steps: [
        "Check whether this deployment supports the app.",
        "Connect the account when setup is ready.",
        "Grant explicit employee permissions.",
        "Run a small read-only test.",
        "Inspect approvals and receipts before broader use.",
      ],
      action: "Open connectors",
      caution:
        entry.status === "Reference"
          ? "This is catalog reference inventory, not a working product path in the current deployment."
          : "Connection, authentication, employee grants, and execution approval are separate steps.",
    };
  return {
    title: "Open this capability",
    steps: [
      "Inspect the current state.",
      "Choose the owning workspace or employee.",
      "Make the smallest explicit change.",
      "Review resulting activity before relying on it.",
    ],
    action: "Open capability",
    caution: "Memory and employee context remain inspectable, editable, and forgettable.",
  };
}

function MarketplaceDetail({
  entry,
  onClose,
}: {
  entry: MarketplaceEntry;
  onClose: () => void;
}): JSX.Element {
  const detail = detailFor(entry);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [onClose]);
  const primary =
    entry.id.startsWith("skill-") && (!entry.added || entry.status === "Update") && entry.onAdd
    ? entry.onAdd
    : entry.onOpen;
  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/35 p-3 sm:items-center"
      role="presentation"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="capability-detail-title"
        className="w-full max-w-xl rounded-2xl border border-[var(--border-1)] bg-[var(--card)] p-5 text-[var(--fg)] shadow-[var(--sh-card)]"
      >
        <div className="flex items-start gap-3">
          <LogoTile name={entry.name} logo={entry.logo} />
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="capability-detail-title" className="text-lg font-semibold">
                  {entry.name}
                </h2>
                <p className="mt-1 text-sm text-[var(--muted-foreground-2)]">{entry.description}</p>
              </div>
              <button
                type="button"
                aria-label="Close capability details"
                ref={closeRef}
                onClick={onClose}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground-2)] hover:bg-[var(--panel)] hover:text-[var(--fg)]"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            {entry.status ? (
              <span className="mt-3 inline-flex rounded-full border border-[var(--border-1)] px-2.5 py-1 text-xs text-[var(--muted-foreground-2)]">
                {entry.status}
              </span>
            ) : null}
          </div>
        </div>
        <div className="mt-5 rounded-xl border border-[var(--border-1)] bg-[var(--panel)] p-4">
          <h3 className="text-sm font-semibold">{detail.title}</h3>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-[var(--muted-foreground-1)]">
            {detail.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
        <p className="mt-4 rounded-xl border border-[var(--border-1)] px-3 py-2 text-xs leading-relaxed text-[var(--muted-foreground-2)]">
          {detail.caution}
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-lg border border-[var(--border-1)] px-4 text-sm font-medium hover:bg-[var(--panel)]"
          >
            Close
          </button>
          <button
            type="button"
            disabled={entry.busy}
            onClick={() => {
              primary();
              if (primary === entry.onOpen) onClose();
            }}
            className="min-h-11 rounded-lg border border-[var(--accent-border)] bg-[var(--primary)] px-4 text-sm font-semibold text-[var(--primary-text)] disabled:opacity-50"
          >
            {entry.busy ? "Working…" : detail.action}
          </button>
        </div>
      </section>
    </div>
  );
}

const PLUGIN_IMPORTS = [
  [
    "hermes",
    "Hermes-style package",
    "Paste declarative plugin.json metadata; hooks and package code never run.",
  ],
  [
    "openclaw",
    "OpenClaw-style package",
    "Translate a static manifest into a reviewed employee bundle.",
  ],
  [
    "grok",
    "Grok-style package",
    "Review role instructions and remote MCP requirements before import.",
  ],
  [
    "chatgpt",
    "ChatGPT-style package",
    "Import metadata only; secrets, scripts and installers are rejected.",
  ],
] as const;

export function CapabilityMarketplaceCatalog({
  workspaceId,
  scopeLabel,
  onOpenAgents,
  onOpenSkills,
  onOpenMcp,
  onOpenConnectors,
  onOpenMemory,
  onImportPlugin,
}: CapabilityMarketplaceCatalogProps): JSX.Element {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"browse" | "added">("browse");
  const [category, setCategory] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [skills, setSkills] = useState<LibrarySkillRow[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(true);
  const [installing, setInstalling] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<MarketplaceEntry | null>(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setSkillsLoading(true);
    void fetch("/api/skills/library", {
      credentials: "same-origin",
      cache: "no-store",
      headers: teamWorkspaceHeaders(workspaceId),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as { skills?: LibrarySkillRow[] };
        if (!cancelled && Array.isArray(body.skills)) setSkills(body.skills);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setSkillsLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [workspaceId]);

  const installSkill = useCallback(
    async (slug: string): Promise<void> => {
      if (installing) return;
      setInstalling(slug);
      setNotice("");
      try {
        const response = await fetch(`/api/skills/library/${encodeURIComponent(slug)}/install`, {
          method: "POST",
          credentials: "same-origin",
          headers: teamWorkspaceHeaders(workspaceId),
        });
        if (!response.ok) throw new Error(`Install failed (${response.status}).`);
      const body = await response.json() as { updated?: boolean };
        setSkills((current) =>
          current.map((skill) =>
            skill.slug === slug ? { ...skill, installed: true, installedStatus: "draft" } : skill,
          ),
        );
        setNotice(
          body.updated
          ? "Skill update saved as a new draft. Review and activate it before employees use the updated instructions."
          : "Skill installed as a draft. Review and activate it in Skills before employees use it.",
        );
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Could not install the skill.");
      } finally {
        setInstalling(null);
      }
    },
    [installing, workspaceId],
  );

  const sections = useMemo<MarketplaceSection[]>(() => {
    const templateEntries: MarketplaceEntry[] = AGENT_TEMPLATES.map((template) => ({
      id: `template-${template.id}`,
      name: template.name,
      description: template.description,
      logo: { kind: "icon", icon: TEMPLATE_ICONS[template.id] ?? Bot } as const,
      status: "Reviewed",
      onOpen: () => onOpenAgents?.(),
    }));
    const pluginEntries: MarketplaceEntry[] = PLUGIN_IMPORTS.map(([id, name, description]) => ({
      id: `plugin-${id}`,
      name,
      description,
      logo: { kind: "icon", icon: Box } as const,
      status: "Static import",
      onOpen: () => onImportPlugin?.(),
    }));
    const skillEntries: MarketplaceEntry[] = skills.map((skill) => ({
      id: `skill-${skill.slug}`,
      name: skill.name,
      description: skill.summary,
      logo: { kind: "icon", icon: Sparkles } as const,
      status: skill.updateAvailable
        ? "Update"
        : skill.installed
          ? skill.installedStatus === "active"
            ? "Installed"
            : "Draft"
          : "Curated",
      added: Boolean(skill.installed),
      busy: installing === skill.slug,
      onOpen: () => onOpenSkills?.(),
      onAdd: () => {
        void installSkill(skill.slug);
      },
    }));
    const mcpEntries: MarketplaceEntry[] = CURATED_MCP_VENDORS.map((vendor) => ({
      id: `mcp-${vendor.catalogId}`,
      name: vendor.name,
      description: vendor.setupNotice,
      logo: { kind: "node", node: <IntegrationLogo providerKey={vendor.catalogId} /> } as const,
      status: vendor.connectionMethods.includes("oauth") ? "OAuth" : "Bearer",
      onOpen: () => onOpenMcp?.(),
    }));
    const connectorEntries: MarketplaceEntry[] = INTEGRATION_CATALOG.map((entry) => ({
      id: `connector-${entry.id}`,
      name: entry.name,
      description: entry.summary,
      logo: { kind: "node", node: <IntegrationLogo providerKey={entry.id} /> } as const,
      status: entry.status === "live" ? "Available" : "Reference",
      onOpen: () => onOpenConnectors?.(),
    }));
    const memoryEntries = [
      {
        id: "memory-facts",
        name: "Banked facts",
        description: "Add, edit, search and forget facts that shape employee recall.",
        icon: Brain,
      },
      {
        id: "memory-sources",
        name: "Private sources",
        description: "Use files, notes and source material through Shiba's knowledge surfaces.",
        icon: Eye,
      },
      {
        id: "memory-working",
        name: "Employee working memory",
        description: "Inspect runtime memory without copying it silently into bundles.",
        icon: Brain,
      },
    ].map(
      (entry): MarketplaceEntry => ({
        id: entry.id,
        name: entry.name,
        description: entry.description,
        logo: { kind: "icon", icon: entry.icon } as const,
        status: "Built in",
        onOpen: () => onOpenMemory?.(),
      }),
    );
    return [
      {
        id: "start",
        title: "Start here",
        entries: [
          {
            id: "agents-directory",
            name: "Agents directory",
            description: "Review employees, role briefs, permissions and runtime state.",
            logo: { kind: "icon", icon: Bot } as const,
            status: "Core",
            onOpen: () => onOpenAgents?.(),
          },
          {
            id: "memory-home",
            name: "Memory",
            description: "Open inspectable, editable and forgettable memory.",
            logo: { kind: "icon", icon: Brain } as const,
            status: "Built in",
            onOpen: () => onOpenMemory?.(),
          },
        ],
      },
      { id: "templates", title: "Employee templates", entries: templateEntries },
      { id: "plugins", title: "Plugin packages", entries: pluginEntries },
      { id: "skills", title: "Skills", entries: skillEntries },
      { id: "mcp", title: "MCP servers", entries: mcpEntries },
      { id: "connectors", title: "Connectors", entries: connectorEntries },
      { id: "memory", title: "Memory", entries: memoryEntries },
    ].filter((section) => section.entries.length > 0);
  }, [
    installing,
    onImportPlugin,
    onOpenAgents,
    onOpenConnectors,
    onOpenMemory,
    onOpenMcp,
    onOpenSkills,
    skills,
  ]);

  const q = query.trim().toLowerCase();
  const openSection = category ? sections.find((section) => section.id === category) : undefined;
  const inCategory = Boolean(openSection && !q);
  const allEntries = sections.flatMap((section) => section.entries);
  const results = q ? allEntries.filter((entry) => matches(q, entry)) : [];
  const addedSkills: MarketplaceEntry[] = skills
    .filter((skill) => skill.installed)
    .map((skill) => ({
      id: `added-skill-${skill.slug}`,
      name: skill.name,
      description: skill.summary,
      logo: { kind: "icon", icon: Sparkles } as const,
      status: skill.installedStatus === "active" ? "Active" : "Draft",
      added: true,
      onOpen: () => onOpenSkills?.(),
    }));
  const addActions = [
    { id: "plugin", label: "Import plugin package", icon: Box, run: () => onImportPlugin?.() },
    { id: "skill", label: "Review skills", icon: Sparkles, run: () => onOpenSkills?.() },
    { id: "mcp", label: "Add MCP server", icon: Server, run: () => onOpenMcp?.() },
  ];

  let body: ReactNode;
  if (q) {
    body = results.length ? (
      <SectionView title="Results" count={results.length}>
        <MarketplaceGrid entries={results} onSelect={setSelected} />
      </SectionView>
    ) : (
      <div className="flex flex-col items-center px-4 py-[72px] text-center">
        <span className="mb-3.5 inline-flex size-11 items-center justify-center rounded-xl bg-[var(--panel)] text-[var(--muted-foreground-2)]">
          <Search className="size-5" aria-hidden="true" />
        </span>
        <h3 className="text-[15px] font-semibold">No capabilities match “{query.trim()}”</h3>
        <p className="mt-1 max-w-[340px] text-[13px] leading-normal text-[var(--muted-foreground-2)]">
          Check the spelling, or import a static plugin package instead.
        </p>
      </div>
    );
  } else if (openSection) {
    body = (
      <section className="pt-[22px]">
        <MarketplaceGrid entries={openSection.entries} onSelect={setSelected} />
      </section>
    );
  } else if (tab === "browse") {
    body = sections.map((section) => (
      <SectionView key={section.id} title={section.title} onOpen={() => setCategory(section.id)}>
        <MarketplaceGrid entries={section.entries.slice(0, 6)} onSelect={setSelected} />
      </SectionView>
    ));
  } else {
    body = addedSkills.length ? (
      <SectionView
        title={scopeLabel === "Workspace" ? "Workspace skills" : "Your skills"}
        count={addedSkills.length}
      >
        <MarketplaceGrid entries={addedSkills} onSelect={setSelected} />
      </SectionView>
    ) : (
      <div className="flex flex-col items-center px-4 py-[72px] text-center">
        <span className="mb-3.5 inline-flex size-11 items-center justify-center rounded-xl bg-[var(--panel)] text-[var(--muted-foreground-2)]">
          <Sparkles className="size-5" aria-hidden="true" />
        </span>
        <h3 className="text-[15px] font-semibold">No installed skills yet</h3>
        <p className="mt-1 max-w-[380px] text-[13px] leading-normal text-[var(--muted-foreground-2)]">
          Installed skills appear here as drafts. Connected apps, MCP servers, memory and employees
          remain managed in their own explicit surfaces.
        </p>
        <button
          type="button"
          onClick={() => setTab("browse")}
          className="mt-4 min-h-9 rounded-[10px] border border-[var(--border-1)] px-3 text-[13px] font-medium hover:bg-[var(--panel)]"
        >
          Browse capabilities
        </button>
      </div>
    );
  }

  return (
    <div
      className="mx-auto max-w-[920px] px-10 pb-14 pt-7 max-lg:px-6 max-lg:pb-12 max-lg:pt-6 max-md:px-3.5 max-md:pb-10 max-md:pt-4"
      data-testid="capability-marketplace-catalog"
    >
      <div className="mb-[18px] flex items-start justify-between gap-6 max-[860px]:flex-col max-[860px]:gap-3.5">
        <div className="flex min-w-0 items-start gap-1.5">
          {inCategory ? (
            <button
              type="button"
              aria-label="Back to marketplace"
              onClick={() => setCategory(null)}
              className="-ml-2.5 inline-flex size-8 items-center justify-center rounded-md text-[var(--muted-foreground-2)] hover:bg-[var(--panel)] hover:text-[var(--fg)]"
            >
              <ArrowLeft className="size-[18px]" aria-hidden="true" />
            </button>
          ) : null}
          <div className="min-w-0">
            <h1 className="text-[22px] font-semibold leading-8 tracking-[-0.015em] text-[var(--fg)]">
              {inCategory ? openSection!.title : "Capability marketplace"}
            </h1>
            <p className="mt-0.5 text-sm text-[var(--muted-foreground-2)]">
              {inCategory
                ? `${openSection!.entries.length} entries`
                : `${scopeLabel} discovery for employees, skills, MCP servers, connectors and memory.`}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5 max-[860px]:w-full">
          <div className="relative flex w-60 items-center max-[860px]:w-auto max-[860px]:flex-1">
            <Search
              className="pointer-events-none absolute left-[11px] size-[15px] text-[var(--muted-foreground-2)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search capabilities"
              aria-label="Search capabilities"
              className="h-9 w-full rounded-[10px] border border-[var(--border-1)] bg-transparent pl-[33px] pr-[30px] text-[13px] text-[var(--fg)] outline-none focus:border-[var(--primary)]"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="absolute right-1.5 inline-flex size-6 items-center justify-center rounded-md text-[var(--muted-foreground-2)] hover:bg-[var(--panel)]"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <div className="relative">
            <button
              type="button"
              aria-expanded={addOpen}
              onClick={() => setAddOpen((open) => !open)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border-1)] bg-[var(--button)] px-3 text-[13px] font-medium text-[var(--fg)] hover:bg-[var(--button-hover)] max-md:w-9 max-md:px-0 max-md:justify-center"
              aria-label="Add capability"
            >
              <Plus className="size-[15px]" aria-hidden="true" />
              <span className="max-md:hidden">Add</span>
              <ChevronDown
                className="-ml-px size-[13px] text-[var(--muted-foreground-2)] max-md:hidden"
                aria-hidden="true"
              />
            </button>
            {addOpen ? (
              <>
                <button
                  type="button"
                  aria-label="Close add menu"
                  className="fixed inset-0 z-10 cursor-default bg-transparent"
                  onClick={() => setAddOpen(false)}
                />
                <div
                  role="menu"
                  className="absolute right-0 z-20 mt-1 min-w-48 rounded-[10px] border border-[var(--border-1)] bg-[var(--card)] p-1 shadow-[var(--sh-card)]"
                >
                  {addActions.map((action) => (
                    <button
                      key={action.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAddOpen(false);
                        action.run();
                      }}
                      className="flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-[var(--fg)] hover:bg-[var(--panel)]"
                    >
                      <action.icon
                        className="size-3.5 text-[var(--muted-foreground-2)]"
                        aria-hidden="true"
                      />
                      {action.label}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>
      {!q && !inCategory ? (
        <div role="tablist" aria-label="Marketplace views" className="-ml-0.5 mb-1.5 flex gap-1">
          {(["browse", "added"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`h-8 rounded-full px-3.5 text-[13px] font-medium transition-colors ${tab === id ? "bg-[var(--panel)] text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:text-[var(--fg)]"}`}
            >
              {id === "browse" ? "Browse" : scopeLabel === "Workspace" ? "Workspace" : "Yours"}
            </button>
          ))}
        </div>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="mb-3 rounded-[10px] border border-[var(--border-1)] bg-[var(--panel)] px-3 py-2 text-xs text-[var(--muted-foreground-1)]"
        >
          {notice}
        </p>
      ) : null}
      {skillsLoading && !q && !inCategory && tab === "browse" ? (
        <p className="text-xs text-[var(--muted-foreground-2)]">Loading curated skills…</p>
      ) : null}
      {body}
      {selected ? <MarketplaceDetail entry={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}
