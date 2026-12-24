import { useId, type JSX } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useAdvancedSwitch } from "../../advanced-switch";
import type { AppNavView } from "../../app-navigation";
import { AppsPartLink } from "./AppsPartLink";
import type { AppsPart } from "./apps-parts";

interface AppsRow {
  name: string;
  line: string;
  /** A part of Apps, or a page of its own. */
  opens: { part: AppsPart } | { view: AppNavView };
  /** Left out where the page does not work in that scope. */
  only?: "team" | "personal";
  /** The server keeps this for the person who runs the deployment; its records can hold deployment credentials. */
  operator?: true;
}

const MCP_ROWS: readonly AppsRow[] = [
  { name: "MCP servers", line: "Add a tool server, then turn on the tools that you need.", opens: { part: "mcp" }, operator: true },
  { name: "MCP clients and tokens", line: "Client configuration, the gateway and agent tokens.", opens: { view: "agents" }, operator: true },
];

const ADVANCED_ROWS: readonly AppsRow[] = [
  { name: "Accounts and access", line: "Check, reconnect or remove an account, and choose who can use it.", opens: { part: "connectors" } },
  { name: "Slack, Teams, Discord and email", line: "Set up the channels where people talk to Shiba.", opens: { part: "channels" } },
  { name: "Custom APIs", line: "Turn a REST API into tools for your employees.", opens: { part: "apis" }, operator: true },
  { name: "Saved logins", line: "Browser sign-ins that approved work can use.", opens: { part: "logins" } },
  { name: "Skill library", line: "Read, install and export skill bundles.", opens: { part: "skill-library" } },
  { name: "Full catalog", line: "Templates, skills, packages and servers in one list.", opens: { part: "marketplace" } },
  { name: "Import a package", line: "Paste a plugin manifest and review it. Its code never runs.", opens: { part: "plugins" } },
  { name: "Stripe, Meta and HubSpot reads", line: "Private reports from your own read-only keys.", opens: { part: "reads" }, only: "team" },
  { name: "Mailbox", line: "An email address for Shiba. You approve each email before it goes out.", opens: { view: "inbox" }, only: "personal" },
  { name: "Spaces", line: "Small hosted apps that belong to a piece of work.", opens: { view: "spaces" }, only: "personal" },
];

const rowClass = "flex w-full min-w-0 items-center gap-3 px-4 py-3 text-left hover:bg-(--surface-subtle) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)";

function RowList({ rows, onNavigate, ...list }: { rows: readonly AppsRow[]; onNavigate?: (view: AppNavView) => void; id?: string; hidden?: boolean }): JSX.Element {
  return (
    <ul {...list} className="divide-y divide-(--border-1) overflow-hidden rounded-(--radius-card-sm) border border-(--border-1) bg-(--card)">
      {rows.map(({ name, line, opens }) => {
        const text = <>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-(--fg)">{name}</span>
            <span className="mt-0.5 block text-[13px] text-(--muted-foreground-1)">{line}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-(--muted-foreground-2)" aria-hidden="true" />
        </>;
        return (
          <li key={name}>
            {"part" in opens
              ? <AppsPartLink part={opens.part} className={rowClass}>{text}</AppsPartLink>
              : <button type="button" className={rowClass} onClick={() => onNavigate?.(opens.view)}>{text}</button>}
          </li>
        );
      })}
    </ul>
  );
}

/** The end of Apps: MCP, then everything else that a developer needs, closed until someone asks for it. */
export function AdvancedApps({ team, invited = false, onNavigate }: { team: boolean; invited?: boolean; onNavigate?: (view: AppNavView) => void }): JSX.Element {
  const [shown, setShown] = useAdvancedSwitch();
  const listId = useId();
  const allowed = (row: AppsRow) => (row.only === undefined || row.only === (team ? "team" : "personal")) && !(invited && row.operator) && ("part" in row.opens || onNavigate !== undefined);
  const mcpRows = MCP_ROWS.filter(allowed);
  return (
    <>
      {mcpRows.length > 0 ? (
        <section className="flex flex-col gap-3 border-t border-(--border-1) pt-6">
          <h2 className="text-base font-semibold text-(--fg)">MCP</h2>
          <RowList rows={mcpRows} onNavigate={onNavigate} />
        </section>
      ) : null}
      <section className="flex flex-col gap-2 border-t border-(--border-1) pt-4">
        <h2>
          <button type="button" aria-expanded={shown} aria-controls={listId} onClick={() => setShown(!shown)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-button text-sm font-medium text-(--muted-foreground-1) hover:text-(--fg) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)">
            Advanced
            <ChevronDown className={`size-3.5 transition-transform duration-150 ${shown ? "" : "-rotate-90"}`} aria-hidden="true" />
          </button>
        </h2>
        <RowList id={listId} hidden={!shown} rows={ADVANCED_ROWS.filter(allowed)} onNavigate={onNavigate} />
      </section>
    </>
  );
}
