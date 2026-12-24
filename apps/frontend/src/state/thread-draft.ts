import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { ConversationMode } from "../conversation-mode";
import type { OnboardingDraftRef } from "../onboarding-draft";
import {
  clearSubmittedDraft,
  readDraft,
  readDraftReference,
  readSubmittedDraft,
  writeDraft,
  writeSubmittedDraft,
} from "../saved";
import { readPromptParam } from "../ui-helpers";

/** Keeps the composer's text per conversation: restores it on a switch, saves it while the person types, and holds a sent text until the send succeeds. */
export function useThreadDraft({
  composerScope,
  orchestratorName,
  sessionsSettledFor,
  task,
  setTask,
  setConversationMode,
}: {
  composerScope: string | null;
  orchestratorName: string | null;
  sessionsSettledFor: string | null;
  task: string;
  setTask: Dispatch<SetStateAction<string>>;
  setConversationMode: (mode: ConversationMode) => void;
}) {
  const latestComposerTask = useRef(task);
  latestComposerTask.current = task;
  const [selectedOnboardingDraftRef, setSelectedOnboardingDraftRef] =
    useState<OnboardingDraftRef | null>(null);
  const latestSelectedDraftRef = useRef(selectedOnboardingDraftRef);
  latestSelectedDraftRef.current = selectedOnboardingDraftRef;
  const selectedOnboardingTaskText = useRef<string | null>(null);
  const initialComposerPrompt = useRef(task);
  const initialVideoHandoff = useRef(
    typeof window !== "undefined" && readPromptParam(window.location.search).createVideo === true,
  );
  const [videoHandoffScope, setVideoHandoffScope] = useState<string | null>(null);
  const consumeVideoHandoff = useCallback(() => setVideoHandoffScope(null), []);
  const quickDraft = useRef<{ scope: string; text: string } | null>(null);
  const draftScope = useRef<string | null>(null);
  const [restoredComposerScope, setRestoredComposerScope] = useState<string | null>(null);
  const composerVisible = composerScope !== null && restoredComposerScope === composerScope;
  const chatMessagesRef = useRef<readonly { id: string }[]>([]);
  const pendingDraft = useRef<{
    ownerId: string;
    scope: string;
    text: string;
    onboardingDraft: OnboardingDraftRef | null;
  } | null>(null);
  const submittedComposerDraft = useRef<{
    scope: string;
    text: string;
    reference: OnboardingDraftRef | null;
  } | null>(null);
  const flushDraft = useCallback(() => {
    const pending = pendingDraft.current;
    pendingDraft.current = null;
    if (pending) writeDraft(pending.scope, pending.text, pending.onboardingDraft, pending.ownerId);
  }, []);
  useEffect(() => {
    // A ?prompt= handoff waits for the session list: a remembered or linked
    // thread decides which composer it lands in.
    if (composerScope && initialComposerPrompt.current && sessionsSettledFor !== orchestratorName)
      return;
    if (draftScope.current !== composerScope) {
      flushDraft(); // the old scope's unwritten keystrokes land before switching
      const handoff = composerScope ? initialComposerPrompt.current : "";
      const keepCurrentTask =
        !handoff && draftScope.current === null && composerScope !== null && task !== "";
      draftScope.current = composerScope;
      setRestoredComposerScope(composerScope);
      if (composerScope && submittedComposerDraft.current?.scope !== composerScope) {
        const recovered = readSubmittedDraft(composerScope);
        // A reload ends the request without a response. Its outbox text becomes a
        // normal draft again, unless the browser already has a newer draft there.
        if (recovered) {
          const delivered = recovered.chatMessageId
            ? chatMessagesRef.current.some((message) => message.id === recovered.chatMessageId)
            : false;
          if (delivered) {
            clearSubmittedDraft(composerScope);
          } else {
            const existing = readDraft(composerScope);
            // Keep the outbox when its recovery write cannot reach storage; a later
            // reload can retry instead of losing the only persistent copy.
            if (existing || writeDraft(composerScope, recovered.text, recovered.onboardingDraft ?? null)) clearSubmittedDraft(composerScope);
          }
        }
      }
      const quick = quickDraft.current?.scope === composerScope ? quickDraft.current : null;
      const saved = composerScope ? readDraft(composerScope) : "";
      // The handoff joins an unsent draft below it instead of replacing it.
      const withHandoff = saved.trim() && saved !== handoff ? `${saved}\n\n${handoff}` : handoff;
      const restored = quick ? quick.text : handoff ? withHandoff : keepCurrentTask ? task : saved;
      quickDraft.current = null;
      if (composerScope) {
        if (handoff && !quick && initialVideoHandoff.current) {
          setVideoHandoffScope(composerScope);
          setConversationMode("chat");
        }
        initialComposerPrompt.current = "";
        initialVideoHandoff.current = false;
      }
      selectedOnboardingTaskText.current = restored;
      setTask(restored);
      if (composerScope && handoff)
        writeDraft(composerScope, restored, null, orchestratorName ?? "");
      setSelectedOnboardingDraftRef(
        composerScope && !keepCurrentTask && !handoff
          ? readDraftReference(composerScope)
          : null,
      );
      return;
    }
    if (!composerScope) return;
    if (quickDraft.current?.scope === composerScope && quickDraft.current.text === task)
      quickDraft.current = null;
    const linked = task === selectedOnboardingTaskText.current ? selectedOnboardingDraftRef : null;
    if (selectedOnboardingDraftRef && !linked) setSelectedOnboardingDraftRef(null);
    pendingDraft.current = {
      ownerId: orchestratorName ?? "",
      scope: composerScope,
      text: task,
      onboardingDraft: linked,
    };
    // An emptied composer (submit or clear) flushes now; typing waits for 300 ms idle.
    if (!task.trim()) return flushDraft();
    const timer = window.setTimeout(flushDraft, 300);
    return () => window.clearTimeout(timer);
  }, [
    composerScope,
    sessionsSettledFor,
    task,
    selectedOnboardingDraftRef,
    flushDraft,
    setConversationMode,
  ]);
  // A failed submit restores its text only into the session it came from.
  const restoreDraft = useCallback(
    (scope: string, text: string, reference?: OnboardingDraftRef | null): boolean => {
      const persistRecoveredDraft = () => {
        if (readDraft(scope)) return true;
        return writeDraft(scope, text, reference);
      };
      if (draftScope.current !== scope) return persistRecoveredDraft();
      // Newer composer state wins over the failed submission. In that case the
      // old outbox no longer needs to be kept as a recovery copy.
      if (latestComposerTask.current !== "" && latestComposerTask.current !== text) return true;
      const selected = latestSelectedDraftRef.current;
      if (
        selected &&
        (selected.draftTaskId !== reference?.draftTaskId ||
          selected.version !== reference?.version)
      )
        return true;
      const persisted = persistRecoveredDraft();
      selectedOnboardingTaskText.current = text;
      setSelectedOnboardingDraftRef(reference ?? null);
      setTask((current) => (current === "" ? text : current));
      return persisted;
    },
    [],
  );
  // A submit moves its text into a small outbox rather than saving it as a
  // normal draft. The composer clears visually at once; only success removes
  // the outbox, while failure or reload can return the text as a draft without
  // overwriting any follow-up draft the user writes meanwhile.
  const preserveComposerForSubmit = useCallback(
    (scope: string, text: string, reference: OnboardingDraftRef | null, chatMessageId?: string) => {
      const persisted = writeSubmittedDraft(scope, text, reference, orchestratorName ?? "", chatMessageId);
      if (persisted) {
        if (pendingDraft.current?.scope === scope) pendingDraft.current = null;
        writeDraft(scope, "", null, orchestratorName ?? "");
      }
      submittedComposerDraft.current = { scope, text, reference };
      setTask("");
    },
    [orchestratorName],
  );
  const finishComposerSubmit = useCallback((scope: string, text: string) => {
    const submitted = submittedComposerDraft.current;
    if (submitted?.scope !== scope || submitted.text !== text) return;
    clearSubmittedDraft(scope);
    submittedComposerDraft.current = null;
  }, []);
  const abandonComposerSubmit = useCallback(
    (scope: string, text: string, reference?: OnboardingDraftRef | null) => {
      const submitted = submittedComposerDraft.current;
      if (submitted?.scope !== scope || submitted.text !== text) return;
      // Persist before clearing the outbox: a failed fetch can reject while the
      // page is already unloading, so a React-state-only restore may never flush.
      if (restoreDraft(scope, text, reference ?? submitted.reference)) clearSubmittedDraft(scope);
      // Drop the in-memory marker even when persistence failed. Keeping the
      // outbox lets a later scope restore or reload retry recovery.
      submittedComposerDraft.current = null;
    },
    [restoreDraft],
  );
  return {
    selectedOnboardingDraftRef,
    setSelectedOnboardingDraftRef,
    selectedOnboardingTaskText,
    videoHandoffScope,
    consumeVideoHandoff,
    quickDraft,
    draftScope,
    composerVisible,
    chatMessagesRef,
    flushDraft,
    restoreDraft,
    preserveComposerForSubmit,
    finishComposerSubmit,
    abandonComposerSubmit,
  };
}
