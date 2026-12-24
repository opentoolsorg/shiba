import {
  MAX_RUN_ATTACHMENT_BYTES,
  MAX_RUN_ATTACHMENTS,
  MAX_RUN_ATTACHMENTS_TOTAL_BYTES,
  type RunAttachment,
} from "@shiba/shared";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { CHAT_ATTACHMENT_NOTICE } from "../composer-submission";
import type { useComposerDraft } from "./composer-draft";

/** The files of the composer: uploads them for the open conversation and holds them in the work draft. */
export function useComposerAttachments({
  attachments,
  selectedSessionId,
  sessionApiAvailable,
  updateWorkDraft,
  setNotice,
}: {
  attachments: RunAttachment[];
  selectedSessionId: string;
  sessionApiAvailable: boolean;
  updateWorkDraft: ReturnType<typeof useComposerDraft>["update"];
  setNotice: Dispatch<SetStateAction<string | null>>;
}) {
  const [attachmentsUploading, setAttachmentsUploading] = useState(false);
  const attachmentsUploadingRef = useRef(false);
  const attachmentsRef = useRef<RunAttachment[]>([]);
  attachmentsRef.current = attachments;
  // Uploads belong to one session; drop results that arrive after switching threads.
  const attachmentsGeneration = useRef(0);
  useEffect(() => {
    attachmentsGeneration.current += 1;
    attachmentsRef.current = [];
    updateWorkDraft({ attachments: [] });
  }, [selectedSessionId, updateWorkDraft]);

  const attachFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || attachmentsUploadingRef.current) return;
      const generation = attachmentsGeneration.current;
      attachmentsUploadingRef.current = true;
      setAttachmentsUploading(true);
      try {
        for (const file of files) {
          if (generation !== attachmentsGeneration.current) return;
          const current = attachmentsRef.current;
          if (current.length >= MAX_RUN_ATTACHMENTS) {
            setNotice(`A run takes at most ${MAX_RUN_ATTACHMENTS} attachments.`);
            continue;
          }
          if (file.size > MAX_RUN_ATTACHMENT_BYTES) {
            setNotice(`Attachment ${file.name} must be at most ${MAX_RUN_ATTACHMENT_BYTES} bytes.`);
            continue;
          }
          if (
            current.reduce((sum, a) => sum + a.size, 0) + file.size >
            MAX_RUN_ATTACHMENTS_TOTAL_BYTES
          ) {
            setNotice(`Attachments must total at most ${MAX_RUN_ATTACHMENTS_TOTAL_BYTES} bytes.`);
            continue;
          }
          const uploadUrl = sessionApiAvailable
            ? `/api/runs/attachments?name=${encodeURIComponent(file.name)}&session=${encodeURIComponent(selectedSessionId)}`
            : `/api/runs/attachments?name=${encodeURIComponent(file.name)}`;
          try {
            const res = await fetch(uploadUrl, {
              method: "POST",
              headers: { "content-type": "application/octet-stream" },
              body: file,
            });
            const data = (await res.json().catch(() => ({}))) as Partial<RunAttachment> & {
              error?: string;
            };
            if (generation !== attachmentsGeneration.current) return;
            if (!res.ok || !data.name || !data.sha256 || typeof data.size !== "number") {
              setNotice(data.error ?? `Failed to upload ${file.name} (${res.status}).`);
              continue;
            }
            if (attachmentsRef.current.some((a) => a.name === data.name)) {
              setNotice(`Two attachments are named ${data.name}.`);
              continue;
            }
            const next = [
              ...attachmentsRef.current,
              { name: data.name, sha256: data.sha256, size: data.size },
            ];
            attachmentsRef.current = next;
            updateWorkDraft({ attachments: next });
          } catch (error) {
            if (generation !== attachmentsGeneration.current) return;
            setNotice(
              `Failed to upload ${file.name}: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      } finally {
        attachmentsUploadingRef.current = false;
        setAttachmentsUploading(false);
      }
    },
    [selectedSessionId, sessionApiAvailable, updateWorkDraft],
  );

  const removeAttachment = useCallback((name: string) => {
    const next = attachmentsRef.current.filter((a) => a.name !== name);
    attachmentsRef.current = next;
    updateWorkDraft({ attachments: next });
    if (next.length === 0) {
      setNotice((current) => current === CHAT_ATTACHMENT_NOTICE ? null : current);
    }
  }, [updateWorkDraft]);
  return {
    attachmentsUploading,
    attachmentsUploadingRef,
    attachmentsRef,
    attachmentsGeneration,
    attachFiles,
    removeAttachment,
  };
}
