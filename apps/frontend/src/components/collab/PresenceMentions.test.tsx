// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { MentionMenu, activeMention, mentionOptions, useMentionAutocomplete, type MentionMember } from "./MentionAutocomplete";
import { PresenceStack, typingSummary } from "./PresenceStack";

afterEach(cleanup);

const viewer = (id: string, label: string, extra: Record<string, unknown> = {}) =>
  ({ viewerId: `00000000-0000-4000-8000-00000000000${id}`, label, actorKind: "human" as const, typing: false, cursor: null, status: "online" as const, lastSeenAt: 1, ...extra });

describe("presence stack and typing text", () => {
  it("shows avatars with status, collapses extras", () => {
    const viewers = [viewer("1", "asha@x.test"), viewer("2", "ben@x.test", { status: "away" }), ...[3, 4, 5, 6].map((n) => viewer(String(n), `u${n}@x.test`))];
    render(<PresenceStack viewers={viewers} selfViewerId={viewers[0]!.viewerId} />);
    expect(screen.getByText("asha, online")).toBeTruthy();
    expect(screen.getByText("ben, away")).toBeTruthy();
    expect(screen.getByText("+2")).toBeTruthy();
  });
  it("shows each person once across tabs and uses any online tab", () => {
    const viewers = [viewer("1", "asha@x.test", { status: "away", typing: true }), viewer("2", "asha@x.test", { typing: true })];
    render(<PresenceStack viewers={viewers} selfViewerId={viewers[0]!.viewerId} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("asha, online, typing")).toBeTruthy();
    expect(typingSummary(viewers, null)).toBe("asha is typing…");
    expect(typingSummary(viewers, viewers[0]!.viewerId)).toBe("");
  });
  it("names typers, skips self, and lists working employees", () => {
    const viewers = [viewer("1", "me@x.test", { typing: true }), viewer("2", "asha@x.test", { typing: true })];
    expect(typingSummary(viewers, viewers[0]!.viewerId)).toBe("asha is typing…");
    expect(typingSummary([...viewers, viewer("3", "Writer", { actorKind: "agent", status: "working" })], null)).toBe("me and asha are typing · Writer is working…");
    expect(typingSummary([viewer("1", "a@x.test")], null)).toBe("");
  });
});

const members: MentionMember[] = [
  { actorId: "human:me@x.test", actorKind: "human", displayName: "Me", userId: "me@x.test", status: "active" },
  { actorId: "human:asha@x.test", actorKind: "human", displayName: "Asha", userId: "asha@x.test", status: "active" },
  { actorId: "agent:writer", actorKind: "agent", displayName: "Writer", userId: "agent:writer", status: "active" },
  { actorId: "human:gone@x.test", actorKind: "human", displayName: "Asher", userId: "gone@x.test", status: "removed" },
];

describe("mention autocomplete", () => {
  it("finds the mention under the caret", () => {
    expect(activeMention("hi @as", 6)).toEqual({ start: 3, query: "as" });
    expect(activeMention("mail a@b.c", 10)).toBeNull();
  });
  it("offers active members except self, with the token that the server parses", () => {
    expect(mentionOptions(members, "", "me@x.test").map((o) => o.token)).toEqual(["@user:asha@x.test", "@agent:writer"]);
    expect(mentionOptions(members, "wri", "me@x.test").map((o) => o.label)).toEqual(["Writer"]);
  });
  it("puts names that start with the query first, and follows a name with a space", () => {
    const team: MentionMember[] = [...members, { actorId: "agent:cag-2", actorKind: "agent", displayName: "Sales Asha", userId: "agent:cag-2", status: "active" }];
    expect(mentionOptions(team, "asha", "me@x.test").map((o) => o.label)).toEqual(["Asha", "Sales Asha"]);
    expect(activeMention("@sales as", 9)).toEqual({ start: 0, query: "sales as" });
    expect(mentionOptions(team, "sales as", "me@x.test").map((o) => o.label)).toEqual(["Sales Asha"]);
    expect(mentionOptions(team, "asha can you", "me@x.test")).toEqual([]);
    expect(activeMention("@asha ", 6)).toBeNull();
  });
  function Composer() {
    const [value, setValue] = useState("");
    const input = useRef<HTMLTextAreaElement>(null);
    const m = useMentionAutocomplete({ members, selfUserId: "me@x.test", value, setValue, input });
    return <div>
      <MentionMenu options={m.options} active={m.active} onPick={m.insert} />
      <textarea aria-label="Message" ref={input} value={value} onChange={(e) => m.onChange(e.target.value, e.target.selectionStart)} onSelect={(e) => m.onSelect(e.currentTarget.selectionStart)} onKeyDown={m.onKeyDown} />
    </div>;
  }
  it("navigates with the keyboard and inserts the name", () => {
    render(<Composer />);
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "ping @", selectionStart: 6 } });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]!.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("ping @Writer ");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
  it("Escape closes the menu without inserting", () => {
    render(<Composer />);
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "@a", selectionStart: 2 } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box.value).toBe("@a");
    fireEvent.change(box, { target: { value: "@w", selectionStart: 2 } });
    expect(screen.getByRole("listbox").textContent).toContain("Writer");
  });
});
