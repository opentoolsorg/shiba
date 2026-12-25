import type { JSX, ReactNode } from "react";
import { ProvidersView } from "../ProvidersView";
import { SettingsSectionBody } from "../settings-sections";
import { UsageBreakdownCard } from "../UsageBreakdownCard";
import { WorkspaceAiPanel } from "../WorkspaceAiPanel";
import { WorkspaceBillingCard } from "../WorkspaceBillingCard";
import { ReadBoundary, SettingsPageFrame, settingsActionClass } from "./SettingsPageChrome";
import { useWorkspaceDetail } from "./WorkspaceSettings";

function More({ children }: { children: ReactNode }): JSX.Element {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}

function TeamAi({ workspaceId, subscriptionsBlocked, onProviderStateChanged, onSelectSection, onChatWithEmployee, onOpenHome }: { workspaceId: string; subscriptionsBlocked: boolean; onProviderStateChanged?: () => void; onSelectSection: (section: string) => void; onChatWithEmployee?: () => void; onOpenHome?: () => void }): JSX.Element {
  const { state, reload } = useWorkspaceDetail(workspaceId);
  return (
    <ReadBoundary state={state} onRetry={reload} what="AI and spending">
      {(workspace) => {
        const canManage = workspace.membership.role !== "member";
        return (
          <>
            {/* The panels below start at level 3. */}
            <h2 className="sr-only">AI key and credits</h2>
            <WorkspaceAiPanel
              workspaceId={workspaceId}
              canManage={canManage}
              managers={workspace.members.filter((member) => member.role !== "member").map((member) => member.userId).slice(0, 3)}
              onChatWithEmployee={onChatWithEmployee}
              onOpenHome={onOpenHome}
            />
            {subscriptionsBlocked ? null : <ProvidersView subscriptionsOnly onProviderStateChanged={onProviderStateChanged} />}
            <WorkspaceBillingCard sessionId="" sessionApiAvailable={false} workspaceId={workspaceId} canManage={canManage} hideUntilUsed />
            <UsageBreakdownCard sessionId="" sessionApiAvailable={false} workspaceId={workspaceId} />
            <More><button type="button" className={settingsActionClass} onClick={() => onSelectSection("billing")}>Balance and top-up history<span aria-hidden="true">→</span></button></More>
          </>
        );
      }}
    </ReadBoundary>
  );
}

/** Which AI pays for the work, and what it costs. A team has its own key; a person has their own providers. */
export function AiSettings({ workspaceId, subscriptionsBlocked = false, onProviderStateChanged, onSelectSection, onChatWithEmployee, onOpenHome }: { workspaceId?: string; /** An invited account: the server refuses its sign-in to a plan. */ subscriptionsBlocked?: boolean; onProviderStateChanged?: () => void; onSelectSection: (section: string) => void; onChatWithEmployee?: () => void; onOpenHome?: () => void }): JSX.Element {
  return (
    <SettingsPageFrame title="AI and spending" description={workspaceId ? "The AI key of this team, its credits, and where the money goes." : "Your AI accounts, your credits, and where the money goes."}>
      {workspaceId ? <TeamAi key={workspaceId} workspaceId={workspaceId} subscriptionsBlocked={subscriptionsBlocked} onProviderStateChanged={onProviderStateChanged} onSelectSection={onSelectSection} onChatWithEmployee={onChatWithEmployee} onOpenHome={onOpenHome} /> : (
        <>
          <SettingsSectionBody section="providers" headingLevel={2} />
          <WorkspaceBillingCard sessionId="" sessionApiAvailable={false} />
          <UsageBreakdownCard sessionId="" sessionApiAvailable={false} />
          <More>
            <button type="button" className={settingsActionClass} onClick={() => onSelectSection("usage")}>Usage by day<span aria-hidden="true">→</span></button>
            <button type="button" className={settingsActionClass} onClick={() => onSelectSection("billing")}>Balance and top-up history<span aria-hidden="true">→</span></button>
          </More>
        </>
      )}
    </SettingsPageFrame>
  );
}
