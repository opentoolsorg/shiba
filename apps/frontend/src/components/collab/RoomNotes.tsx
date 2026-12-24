import type { Dispatch, JSX, SetStateAction } from "react";
import { type CollaborationApi, type MutateRoom, request, type RoomDetail } from "../../collaboration-client";

/** The notes shared with the room. A ticked note goes with the next handoff. */
export function RoomNoteList({ detail, activeRoomId, ownsRoom, busy, personLabel, selectedMemoryIds, setSelectedMemoryIds, setHandoffRequestId, api, mutate }: {
  detail: RoomDetail;
  activeRoomId: string;
  ownsRoom: boolean;
  busy: boolean;
  personLabel: (userId: string) => string;
  selectedMemoryIds: string[];
  setSelectedMemoryIds: Dispatch<SetStateAction<string[]>>;
  setHandoffRequestId: (id: string) => void;
  api: CollaborationApi;
  mutate: MutateRoom;
}): JSX.Element {
  return (
    <>
      <h3 className="mb-2 text-xs font-semibold">Shared room notes</h3>
      <p className="mb-2 text-[12px] text-(--muted-foreground-2)">
        Notes are visible to this room’s members. Select up to eight for the next
        handoff; their exact versions are included in human approval.
      </p>
      <ul aria-label="Shared room notes" className="flex flex-col gap-2">
        {(detail.memory ?? [])
          .filter((note) => note.revokedAt === null)
          .map((note) => (
            <li
              key={note.id}
              className="rounded-lg border border-(--border-1) p-3 text-[12px]"
            >
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  aria-label={`Use shared note ${note.title} in next handoff`}
                  checked={selectedMemoryIds.includes(note.id)}
                  disabled={
                    busy ||
                    (!selectedMemoryIds.includes(note.id) &&
                      selectedMemoryIds.length >= 8)
                  }
                  onChange={(event) => {
                    setSelectedMemoryIds((current) =>
                      event.target.checked
                        ? [...current, note.id]
                        : current.filter((id) => id !== note.id),
                    );
                    setHandoffRequestId("");
                  }}
                />
                <span className="min-w-0 wrap-break-word font-semibold">
                  {note.title} · v{note.version}
                </span>
              </label>
              <p className="mt-1 whitespace-pre-wrap wrap-break-word">{note.content}</p>
              <p className="mt-1 text-(--muted-foreground-2)">
                Shared by {personLabel(note.createdByUserId)}
              </p>
              {(ownsRoom ||
                note.createdByUserId === detail.currentUserId) && (
                <button
                  type="button"
                  aria-label={`Revoke shared note ${note.title}`}
                  disabled={busy}
                  onClick={() =>
                    void mutate(() =>
                      api(
                        `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/memory/${encodeURIComponent(note.id)}`,
                        request("DELETE", { version: note.version }),
                      ),
                    )
                  }
                  className="mt-1 min-h-11 px-2 text-(--danger-fg) disabled:opacity-50"
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
      </ul>
    </>
  );
}

export function RoomNoteForm({ activeRoomId, busy, memoryTitle, setMemoryTitle, memoryContent, setMemoryContent, api, mutate }: {
  activeRoomId: string;
  busy: boolean;
  memoryTitle: string;
  setMemoryTitle: (title: string) => void;
  memoryContent: string;
  setMemoryContent: (content: string) => void;
  api: CollaborationApi;
  mutate: MutateRoom;
}): JSX.Element {
  return (
    <form
      className="mt-2 flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!memoryTitle.trim() || !memoryContent.trim()) return;
        void mutate(async () => {
          await api(
            `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/memory`,
            request("POST", {
              id: `ctx_${crypto.randomUUID()}`,
              title: memoryTitle.trim(),
              content: memoryContent.trim(),
            }),
          );
          setMemoryTitle("");
          setMemoryContent("");
        });
      }}
    >
      <input
        aria-label="Shared note title"
        value={memoryTitle}
        onChange={(event) => setMemoryTitle(event.target.value)}
        maxLength={120}
        placeholder="Shared note title"
        className="min-h-11 min-w-0 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
      />
      <textarea
        aria-label="Shared note content"
        value={memoryContent}
        onChange={(event) => setMemoryContent(event.target.value)}
        maxLength={4000}
        rows={3}
        placeholder="Context to share with this room"
        className="min-h-11 min-w-0 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
      />
      <button
        type="submit"
        disabled={busy || !memoryTitle.trim() || !memoryContent.trim()}
        className="min-h-11 rounded-full border border-(--border-1) px-2 py-2 text-xs disabled:opacity-50"
      >
        Share note with room
      </button>
    </form>
  );
}
