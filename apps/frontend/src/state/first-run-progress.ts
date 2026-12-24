import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppNavView } from "../app-navigation";
import type { FirstRunProgressSnapshot, FirstRunStepId } from "../components/FirstRunWizard";
import type { AuthMode } from "../identity";
import { enableChecklist } from "../onboarding-checklist";
import { opensFirstRunHere } from "../onboarding-journey";
import { type FirstRunProgressUpdate, OnboardingProgressClient } from "../onboarding-progress-client";

/** The saved setup progress of the account, whether the setup screen shows, and the checklist that setup unlocks. */
export function useFirstRunProgress({
  authMode,
  orchestratorName,
  teamWorkspaceId,
  privateDataEnabled,
  currentNavigation,
}: {
  authMode: AuthMode | null;
  orchestratorName: string | null;
  teamWorkspaceId: string;
  privateDataEnabled: boolean;
  currentNavigation: RefObject<{ view: AppNavView }>;
}) {
  // First-run progress belongs to the authenticated account; activation also
  // requires an explicitly approved artifact, not just setup dismissal/run completion.
  const [showFirstRun, setShowFirstRun] = useState(false);
  // Completed work this account already has outside onboarding means it is not a
  // first-run account. The runs read settles after the progress read, so the
  // answer is remembered and applied when it lands.
  const returningWorkRef = useRef(false);
  // Only a guide that opened itself is closed by a later runs read; a guide the
  // person opened from the rail or the account menu is theirs to keep open.
  const journeyAutoOpened = useRef(false);
  const [storedFirstRunProgress, setFirstRunProgress] = useState<FirstRunProgressSnapshot | null>(
    null,
  );
  const [firstRunProgressOwner, setFirstRunProgressOwner] = useState<string | null>(null);
  const firstRunProgress =
    firstRunProgressOwner === orchestratorName ? storedFirstRunProgress : null;
  const firstRunProgressClient = useRef<OnboardingProgressClient | null>(null);
  if (!firstRunProgressClient.current) {
    firstRunProgressClient.current = new OnboardingProgressClient(
      (input, init) => fetch(input, init),
      setFirstRunProgress,
    );
  }
  const refreshFirstRunProgress = useCallback(async (): Promise<void> => {
    await firstRunProgressClient.current?.read();
  }, []);
  const updateFirstRunProgress = useCallback((body: FirstRunProgressUpdate): Promise<void> => {
    return (
      firstRunProgressClient.current?.update(body) ??
      Promise.reject(new Error("Onboarding progress client is unavailable."))
    );
  }, []);
  const resumeFirstRunProgress = useCallback(
    () => updateFirstRunProgress({ action: "resume" }),
    [updateFirstRunProgress],
  );
  const saveFirstRunStep = useCallback(
    (currentStep: FirstRunStepId) => updateFirstRunProgress({ action: "step", currentStep }),
    [updateFirstRunProgress],
  );
  const checklistScope = teamWorkspaceId || orchestratorName;
  const checklistScopes = useMemo(
    // Keep both the exact personal checklist key and the canonical actor id: Access can
    // return a mixed-case email, while workspace actors are lowercase.
    () => [...new Set([checklistScope ?? "", orchestratorName ?? "", orchestratorName?.trim().toLowerCase() ?? ""].filter(Boolean))],
    [checklistScope, orchestratorName],
  );
  // First-task completion means a prepared task: saving any answer already assigns a draft ID,
  // so the draft's ID alone must never count as a started task.
  const draftTaskPrepared = firstRunProgress?.draftTask?.preparedAt != null;
  const dismissFirstRunProgress = useCallback(
    (currentStep: FirstRunStepId) => {
      // Skipping the advanced setup guide earns the checklist just like skipping the setup conversation.
      if (checklistScope) enableChecklist(checklistScope, draftTaskPrepared);
      return updateFirstRunProgress({ action: "dismiss", currentStep });
    },
    [checklistScope, draftTaskPrepared, updateFirstRunProgress],
  );
  const dismissOutcomeSetup = useCallback(
    () => {
      if (checklistScope) enableChecklist(checklistScope, draftTaskPrepared);
      return updateFirstRunProgress({ action: "dismiss" });
    },
    [checklistScope, draftTaskPrepared, updateFirstRunProgress],
  );
  // Closing setup without finishing or skipping is still an abandon for now: the checklist
  // carries the remaining steps, so closing must unlock it too.
  const closeFirstRunSetup = useCallback(() => {
    if (checklistScope) enableChecklist(checklistScope, draftTaskPrepared);
    setShowFirstRun(false);
  }, [checklistScope, draftTaskPrepared]);
  // Finishing setup (a prepared first task) or skipping it both earn the checklist.
  const draftPreparedAt = firstRunProgress?.draftTask?.preparedAt ?? null;
  const setupDismissedAt = firstRunProgress?.dismissedAt ?? null;
  useEffect(() => {
    // Only credit progress owned by the current orchestrator; a stale snapshot from the previous
    // workspace must not enable or complete the new workspace's checklist. Personal progress never
    // credits a team workspace: team completion comes from staging a verified team task.
    if (!checklistScope || teamWorkspaceId || firstRunProgressOwner !== orchestratorName) return;
    if (draftPreparedAt !== null) enableChecklist(checklistScope, true);
    // A saved dismissal from before the checklist existed still counts as skipping setup.
    else if (setupDismissedAt !== null) enableChecklist(checklistScope, false);
  }, [checklistScope, teamWorkspaceId, draftPreparedAt, setupDismissedAt, firstRunProgressOwner, orchestratorName]);
  useEffect(() => {
    if (authMode !== "better-auth" || !privateDataEnabled || orchestratorName === null) {
      firstRunProgressClient.current?.reset();
      setFirstRunProgressOwner(null);
      setShowFirstRun(false);
      return;
    }
    firstRunProgressClient.current?.reset();
    setFirstRunProgress(null);
    setFirstRunProgressOwner(orchestratorName);
    const navigation = currentNavigation.current;
    let cancelled = false;
    void firstRunProgressClient
      .current!.read()
      .then((progress) => {
        if (!cancelled && progress) {
          // A prepared draft does not end the flow: the journey resumes at approval
          // and result. Only a recorded deliverable review or an explicit dismissal
          // stops it opening, and so does a completed run this account already has
          // outside onboarding — that check needs the runs read, which may land later.
          const show =
            progress.activatedAt === null &&
            progress.dismissedAt === null &&
            !returningWorkRef.current;
          if (navigation === currentNavigation.current && opensFirstRunHere(navigation.view)) {
            journeyAutoOpened.current = show;
            setShowFirstRun(show);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFirstRunProgress(null);
          if (navigation === currentNavigation.current && opensFirstRunHere(navigation.view)) {
            setShowFirstRun(true);
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authMode, orchestratorName, privateDataEnabled]);
  return {
    showFirstRun,
    setShowFirstRun,
    returningWorkRef,
    journeyAutoOpened,
    firstRunProgress,
    firstRunProgressClient,
    refreshFirstRunProgress,
    updateFirstRunProgress,
    resumeFirstRunProgress,
    saveFirstRunStep,
    checklistScope,
    checklistScopes,
    dismissFirstRunProgress,
    dismissOutcomeSetup,
    closeFirstRunSetup,
  };
}
