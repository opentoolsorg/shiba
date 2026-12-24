import { type JSX, useRef } from "react";
import { Paperclip, X } from "lucide-react";
import type { RunAttachment } from "@shiba/shared";
import { formatBytes } from "../../ui-helpers";
import { Tooltip } from "../Tooltip";

export function AttachmentChips({ attachments, attachmentsUploading, onRemoveAttachment }: {
  attachments: readonly RunAttachment[];
  attachmentsUploading: boolean;
  onRemoveAttachment?: (name: string) => void;
}): JSX.Element {
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {attachments.map((file) => (
        <span
          key={file.name}
          className="inline-flex items-center gap-1 text-[12px] font-medium px-2 py-0.5 rounded-button border border-(--border-1) bg-(--card) text-(--fg)"
        >
          <Paperclip aria-hidden="true" className="size-2.5 text-(--muted-foreground-2)" />
          <span>{file.name}</span>
          <span className="text-(--muted-foreground-2)">({formatBytes(file.size)})</span>
          {onRemoveAttachment ? (
            <button
              type="button"
              aria-label={`Remove ${file.name}`}
              onClick={() => onRemoveAttachment(file.name)}
              className="hover:text-(--fg) cursor-pointer text-(--muted-foreground-2)"
            >
              <X aria-hidden="true" className="size-2.5" />
            </button>
          ) : null}
        </span>
      ))}
      {attachmentsUploading ? (
        <span className="text-[12px] text-(--muted-foreground-2) font-medium">
          Uploading…
        </span>
      ) : null}
    </div>
  );
}

export function AttachFilesButton({ attachmentsUploading, onAttachFiles }: {
  attachmentsUploading: boolean;
  onAttachFiles: (files: File[]) => void;
}): JSX.Element {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <input
        type="file"
        ref={fileInputRef}
        multiple
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          if (files.length > 0) {
            onAttachFiles(files);
          }
          e.target.value = "";
        }}
      />
      <Tooltip content="Attach files" side="top">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={attachmentsUploading}
          aria-label="Attach files"
          className="inline-flex items-center justify-center size-8 touch:min-h-11 touch:w-11 rounded-button border text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) border-(--border-1) transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Paperclip aria-hidden="true" className="size-4" />
        </button>
      </Tooltip>
    </>
  );
}
