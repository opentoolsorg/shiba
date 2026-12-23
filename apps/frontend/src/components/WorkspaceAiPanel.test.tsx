// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkspaceAiStatus } from "@shiba/shared";
import { ConfirmHost } from "./ui/ConfirmDialog";
import { WorkspaceAiPanel } from "./WorkspaceAiPanel";

const WORKSPACE = `ws_${"a".repeat(24)}`;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const none: WorkspaceAiStatus = {
  configured: false, provider: null, model: null, backgroundModel: null, dailyReplyLimit: 300, repliesToday: 0, keys: [],
};
const anthropic: WorkspaceAiStatus = {
  configured: true, provider: "anthropic", model: "claude-sonnet-5-6", backgroundModel: "claude-haiku-5-5",
  dailyReplyLimit: 300, repliesToday: 12, keys: [{ provider: "anthropic", configured: true, last4: "4321" }],
};

/** A small copy of the route: it answers reads with `status` and records every write. */
function api(status: WorkspaceAiStatus, answers: Record<string, () => Response> = {}) {
  const writes: { method: string; path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    expect(new Headers(init.headers).get("X-Shiba-Workspace")).toBe(WORKSPACE);
    const path = String(input).replace("/api/org/model-keys", ""), method = init.method ?? "GET";
    if (method === "GET") return Response.json({ ok: true, settings: status });
    writes.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return answers[path]?.() ?? Response.json({ ok: true, settings: status });
  }));
  return writes;
}
const panel = (canManage: boolean, onChatWithEmployee?: () => void, onOpenHome?: () => void) =>
  render(<><WorkspaceAiPanel workspaceId={WORKSPACE} canManage={canManage} managers={["owner@example.test"]} onChatWithEmployee={onChatWithEmployee} onOpenHome={onOpenHome} /><ConfirmHost /></>);
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

it("saves a new key first, then the choice, checks the key, and goes on at Home", async () => {
  const writes = api(none, {
    "/settings": () => Response.json({ ok: true, settings: anthropic }),
    "/test": () => Response.json({ ok: true, message: "Anthropic accepted the key and the models." }),
  });
  const onOpenHome = vi.fn();
  panel(true, undefined, onOpenHome);
  await screen.findByLabelText("API key");
  expect(screen.getByRole("link", { name: /^Get a key from Anthropic/ }).getAttribute("href")).toBe("https://platform.claude.com/settings/keys");
  expect(field("Model for replies").value).toBe("claude-sonnet-5-6");
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(field("API key"), { target: { value: " sk-new " } });
  fireEvent.change(field("AI replies allowed each day"), { target: { value: "40" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByText("Saved. Anthropic accepted the key and the models.")).getAttribute("role")).toBe("status");
  expect(writes).toEqual([
    { method: "PUT", path: "/anthropic", body: { apiKey: "sk-new" } },
    { method: "PUT", path: "/settings", body: { provider: "anthropic", model: "claude-sonnet-5-6", backgroundModel: "claude-haiku-5-5", dailyReplyLimit: 40 } },
    { method: "POST", path: "/test", body: { provider: "anthropic", apiKey: "sk-new", model: "claude-sonnet-5-6", backgroundModel: "claude-haiku-5-5" } },
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Go on at Home" }));
  expect(onOpenHome).toHaveBeenCalledOnce();
  expect(field("API key").value).toBe("");
  expect(field("API key").placeholder).toBe("Saved. Ends in 4321");
});

it("keeps a new key that the provider refuses, says so, and offers no chat with it", async () => {
  api(none, {
    "/settings": () => Response.json({ ok: true, settings: anthropic }),
    "/test": () => Response.json({ ok: false, message: "Anthropic refused this key." }),
  });
  panel(true, vi.fn(), vi.fn());
  fireEvent.change(await screen.findByLabelText("API key"), { target: { value: "sk-wrong" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Saved, but it does not work yet. Anthropic refused this key.");
  expect(field("API key").placeholder).toBe("Saved. Ends in 4321");
  expect(screen.queryByRole("button", { name: /Chat with|Go on/ })).toBeNull();
});

it("shows a stored key as saved when the choice after it is refused", async () => {
  const writes = api(none, { "/settings": () => Response.json({ ok: false, error: "Check the model name." }, { status: 400 }) });
  panel(true);
  fireEvent.change(await screen.findByLabelText("API key"), { target: { value: "sk-new-9876" } });
  fireEvent.change(field("Model for replies"), { target: { value: "claude sonnet" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Check the model name.");
  expect(field("API key").value).toBe("");
  expect(field("API key").placeholder).toBe("Saved. Ends in 9876");
  expect(field("Model for replies").value).toBe("claude sonnet");
  expect(screen.getByRole("button", { name: "Remove key" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(writes.map((write) => write.path)).toEqual(["/anthropic", "/settings", "/settings"]));
});

it("offers a chat after a save, only when there is an employee to chat with", async () => {
  api(anthropic);
  const onChat = vi.fn();
  const view = panel(true, onChat);
  const chat = () => screen.queryByRole("button", { name: "Chat with an employee" });
  await screen.findByLabelText("API key");
  expect(chat()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Saved.");
  fireEvent.click(screen.getByRole("button", { name: "Chat with an employee" }));
  expect(onChat).toHaveBeenCalledOnce();
  view.unmount();
  panel(true);
  await screen.findByLabelText("API key");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Saved.");
  expect(chat()).toBeNull();
});

it("tests the saved key and shows the answer", async () => {
  const writes = api(anthropic, { "/test": () => Response.json({ ok: false, message: "Anthropic refused this key." }) });
  panel(true);
  fireEvent.click(await screen.findByRole("button", { name: "Test" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Anthropic refused this key.");
  expect(writes).toEqual([
    { method: "POST", path: "/test", body: { provider: "anthropic", model: "claude-sonnet-5-6", backgroundModel: "claude-haiku-5-5" } },
  ]);
});

it("fills the defaults of another provider, asks for an xAI model and checks the limit", async () => {
  api(anthropic);
  panel(true);
  const provider = await screen.findByLabelText("AI provider");
  fireEvent.change(provider, { target: { value: "openrouter" } });
  expect(field("Model for replies").value).toBe("anthropic/claude-sonnet-5.6");
  expect(screen.queryByRole("button", { name: "Remove key" })).toBeNull();
  fireEvent.change(provider, { target: { value: "xai" } });
  fireEvent.change(field("API key"), { target: { value: "xai-key" } });
  const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  expect(screen.getByText("Type the name of a model to save or test.")).toBeTruthy();
  fireEvent.change(field("Model for replies"), { target: { value: "grok-4" } });
  expect(save.disabled).toBe(false);
  fireEvent.change(field("AI replies allowed each day"), { target: { value: "10001" } });
  expect(save.disabled).toBe(true);
  const hint = screen.getByText("Use a whole number from 0 to 10,000.");
  expect(field("AI replies allowed each day").getAttribute("aria-describedby")).toBe(hint.id);
});

it("removes a key only after a confirmation", async () => {
  const writes = api(anthropic);
  panel(true);
  fireEvent.click(await screen.findByRole("button", { name: "Remove key" }));
  await screen.findByText("Remove the Anthropic key?");
  expect(writes).toEqual([]);
  fireEvent.click(screen.getAllByRole("button", { name: "Remove key" }).at(-1)!);
  expect(await screen.findByText("The Anthropic key is removed.")).toBeTruthy();
  expect(writes).toEqual([{ method: "DELETE", path: "/anthropic", body: undefined }]);
});

it("shows a member one sentence and who to ask, with no controls", async () => {
  const { keys: _keys, ...seen } = anthropic;
  api(seen);
  const view = panel(false);
  expect(await screen.findByText(/uses Anthropic \(claude-sonnet-5-6\)\. 12 of 300 AI replies are used today\. To change this, ask owner@example\.test\./)).toBeTruthy();
  expect(view.container.querySelectorAll("input, select, button")).toHaveLength(0);
});
