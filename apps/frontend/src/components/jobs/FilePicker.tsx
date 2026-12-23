import type { KnowledgeFile } from "@shiba/shared";
import { type JSX, useCallback, useEffect, useRef, useState } from "react";
import { uploadFile } from "../../files-upload-client";
import { listQuestionFiles } from "../../jobs-client";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { formatTimeAgo } from "../../ui-helpers";
import { viewButtonClass } from "../ui/button-classes";
import type { ExampleFile } from "./examples";
import { Field, fieldClass } from "./job-ui";

/** Choose a CSV this person can read, or upload one that only they can see. */
export function FilePicker({ workspaceId, hint, fileId, disabled, uploading, example, onExample, onFileId, onUploading, onError }: {
  workspaceId: string | null;
  hint: string;
  fileId: string;
  disabled: boolean;
  /** The form holds this, so it cannot start a job on the old file during an upload. */
  uploading: boolean;
  /** Offered to a person who has no CSV here yet. */
  example?: ExampleFile;
  onExample?: () => void;
  onFileId: (id: string) => void;
  onUploading: (uploading: boolean) => void;
  onError: (message: string | null) => void;
}): JSX.Element {
  const [files, setFiles] = useState<KnowledgeFile[] | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      setFiles(await listQuestionFiles(workspaceId));
    } catch (cause) {
      setFiles([]);
      onError(cause instanceof Error ? cause.message : "Your files could not load.");
    }
  }, [workspaceId, onError]);
  useEffect(() => void refresh(), [refresh]);

  async function upload(file: File) {
    onUploading(true);
    onError(null);
    try {
      const saved = await uploadFile(file, {
        scope: "personal",
        folderId: null,
        headers: teamWorkspaceHeaders(workspaceId ?? undefined),
      });
      await refresh();
      if (saved) onFileId(saved.id);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "The file could not be uploaded.");
    } finally {
      onUploading(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Field label="File" hint={hint}>
        {(control) => (
          <select {...control} className={`${fieldClass} min-h-11`} value={fileId} required disabled={disabled || uploading || !files?.length}
            onChange={(event) => onFileId(event.target.value)}>
            <option value="">{files === null ? "Loading your files" : files.length ? "Choose a file" : "No CSV files yet"}</option>
            {files?.map((file) => (
              <option key={file.id} value={file.id}>{file.name}{file.scope === "workspace" ? " (shared)" : ""}, {formatTimeAgo(file.updatedAt)}</option>
            ))}
          </select>
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={viewButtonClass} disabled={disabled || uploading} onClick={() => fileInput.current?.click()}>
          {uploading ? "Uploading" : "Upload a CSV"}
        </button>
        {example && files?.length === 0 ? (
          <button type="button" className={viewButtonClass} disabled={disabled || uploading}
            onClick={() => {
              onExample?.();
              void upload(new File([example.text()], example.name, { type: "text/csv" }));
            }}>
            Use an example file
          </button>
        ) : null}
        <input ref={fileInput} type="file" accept=".csv,text/csv" className="hidden" aria-label="CSV file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void upload(file);
          }} />
      </div>
    </div>
  );
}
