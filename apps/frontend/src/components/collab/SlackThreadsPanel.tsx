import type { JSX } from "react";
import { type CollaborationApi, type MutateRoom, request, type RoomDetail } from "../../collaboration-client";

/** The Slack tab: the threads linked to the room, and the messages that wait for approval to go there. */
export function SlackThreadsPanel({ detail, activeRoomId, ownsRoom, busy, selectedSlackSource, setSelectedSlackSource, api, mutate }: {
  detail: RoomDetail;
  activeRoomId: string;
  ownsRoom: boolean;
  busy: boolean;
  selectedSlackSource: string;
  setSelectedSlackSource: (source: string) => void;
  api: CollaborationApi;
  mutate: MutateRoom;
}): JSX.Element {
  const linkSlackSource = () => {
    if (!activeRoomId || !selectedSlackSource) return;
    const [teamId, channelId, threadTs] = selectedSlackSource.split("|");
    if (!teamId || !channelId || !threadTs) return;
    void mutate(async () => {
      await api(
        `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/slack-links`,
        request("POST", { teamId, channelId, threadTs }),
      );
      setSelectedSlackSource("");
    });
  };

  const approveSlackDeliveryIntent = (intentId: string) => {
    if (!activeRoomId) return;
    void mutate(() =>
      api(
        `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/slack-delivery/${encodeURIComponent(intentId)}/approve`,
        request("POST", {}),
      ),
    );
  };

  return (
    <>
      <h3 className="mb-2 text-xs font-semibold">Slack thread continuity</h3>
      <p className="mb-2 text-[12px] text-(--muted-foreground-2)">
        Only Slack threads allowed by the configured owner and audience policy
        appear here. Linking shares that exact thread with authorized room members.
        Sending a room message to Slack requires separate approval.
      </p>
      {ownsRoom && (
        <div className="flex gap-2">
          <select
            aria-label="Verified Slack thread"
            value={selectedSlackSource}
            onChange={(event) => setSelectedSlackSource(event.target.value)}
            className="min-h-11 min-w-0 flex-1 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
          >
            <option value="">Select observed thread</option>
            {(detail.slackSources ?? [])
              .filter((source) => !source.mappedRoomId)
              .map((source) => (
                <option
                  key={`${source.teamId}|${source.channelId}|${source.threadTs}`}
                  value={`${source.teamId}|${source.channelId}|${source.threadTs}`}
                >
                  {source.teamId} / {source.channelId} / {source.threadTs}
                </option>
              ))}
          </select>
          <button
            type="button"
            disabled={busy || !selectedSlackSource}
            onClick={linkSlackSource}
            className="min-h-11 rounded-full border border-(--border-1) px-2 py-2 text-xs disabled:opacity-50"
          >
            Link
          </button>
        </div>
      )}
      <ul className="mt-2 flex flex-col gap-1 text-[12px]">
        {(detail.slackLinks ?? []).map((link) => (
          <li key={link.linkId} className="rounded-lg border border-(--border-1) p-3">
            <div className="flex items-start justify-between gap-2">
              <span className="break-all">
                {link.status}: {link.teamId}/{link.channelId}/{link.threadTs}
              </span>
              {ownsRoom && link.status === "active" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void mutate(() =>
                      api(
                        `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/slack-links/${encodeURIComponent(link.linkId)}`,
                        { method: "DELETE" },
                      ),
                    )
                  }
                  className="min-h-11 shrink-0 px-2 text-(--danger-fg)"
                >
                  Revoke
                </button>
              )}
            </div>
            {link.status === "active" && (
              <p className="mt-1 text-(--muted-foreground-2)">
                {link.outboundConfigured
                  ? "Room messages can create delivery intents; no Slack message is sent."
                  : "Outbound delivery is disabled; configure the existing Slack approvals channel to create an intent."}
              </p>
            )}
          </li>
        ))}
        {(detail.slackLinks ?? []).length === 0 && (
          <li className="text-(--muted-foreground-2)">No Slack threads linked.</li>
        )}
      </ul>
      {(detail.slackDeliveryIntents ?? []).length > 0 && (
        <ul
          aria-label="Slack delivery intents"
          className="mt-2 flex flex-col gap-1 text-[12px]"
        >
          {detail.slackDeliveryIntents?.map((intent) => (
            <li key={intent.intentId}>
              <p className="whitespace-pre-wrap wrap-break-word">
                Approved content: {intent.content}
              </p>
              <span>
                Delivery {intent.deliveryStatus} · #{intent.channelId}
                {intent.receiptTs ? ` · Slack receipt ${intent.receiptTs}` : ""}
                {intent.deliveryStatus === "unknown"
                  ? " · outcome unknown; not retried"
                  : ""}
              </span>
              {detail.canApproveSlackOutbox &&
                detail.slackOutboxEnabled &&
                intent.status === "pending" &&
                intent.deliveryStatus === "awaiting_approval" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => approveSlackDeliveryIntent(intent.intentId)}
                    className="ml-2 min-h-11 px-2 underline disabled:opacity-50"
                  >
                    Approve and send
                  </button>
                )}
              {intent.outcomeDetail && <p>{intent.outcomeDetail}</p>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
