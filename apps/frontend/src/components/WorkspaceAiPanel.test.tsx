// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkspaceAiStatus } from "@shiba/shared";
import { ConfirmHost } from "./ui/ConfirmDialog";
import { WorkspaceAiPanel } from "./WorkspaceAiPanel";

const WORKSPACE = `ws_${"a".repeat(24)}`;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
const provider = (name: RegExp) => screen.findByRole("radio", { name });

const WORKS = { ok: true, message: "Anthropic answered. The key works." };
const isMain = (name: string) => screen.getByRole("button", { name }).className.includes("bg-(--primary)");
const details = () => screen.getByText(/^How to get a key/).closest("details")!;

it("lets the server check a new key with its models, then offers a chat as the one main button", async () => {
  const writes = api(none, {
    "/anthropic": () => Response.json({ ok: true, check: WORKS }),
    "/settings": () => Response.json({ ok: true, settings: anthropic }),
  });
  const onChat = vi.fn(), onOpenHome = vi.fn();
  panel(true, onChat, onOpenHome);
  await screen.findByLabelText("AI key");
  expect(field("Model for replies").value).toBe("claude-sonnet-5-6");
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  expect(isMain("Save")).toBe(true);
  expect(details().open).toBe(true);
  fireEvent.change(field("AI key"), { target: { value: " sk-new " } });
  fireEvent.change(field("AI replies allowed each day"), { target: { value: "40" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByText("Saved. Anthropic answered. The key works.")).getAttribute("role")).toBe("status");
  expect(writes).toEqual([
    { method: "PUT", path: "/anthropic", body: { apiKey: "sk-new", model: "claude-sonnet-5-6", backgroundModel: "claude-haiku-5-5" } },
    { method: "PUT", path: "/settings", body: { provider: "anthropic", model: "claude-sonnet-5-6", backgroundModel: "claude-haiku-5-5", dailyReplyLimit: 40 } },
  ]);
  expect(["Chat with an employee", "Go on at Home", "Save"].map(isMain)).toEqual([true, false, false]);
  fireEvent.click(screen.getByRole("button", { name: "Chat with an employee" }));
  fireEvent.click(screen.getByRole("button", { name: "Go on at Home" }));
  expect([onChat, onOpenHome].map((open) => open.mock.calls.length)).toEqual([1, 1]);
  expect(field("AI key").value).toBe("");
  expect(field("AI key").placeholder).toBe("Saved. Ends in 4321");
  expect(details().open).toBe(false);
});

it("keeps the models closed after a save, and brings the result into view for eyes and for a screen reader", async () => {
  api(none, { "/anthropic": () => Response.json({ ok: true, check: WORKS }), "/settings": () => Response.json({ ok: true, settings: anthropic }) });
  const shown: string[] = [];
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) { shown.push(this.textContent ?? ""); });
  panel(true, vi.fn());
  fireEvent.change(await screen.findByLabelText("AI key"), { target: { value: "sk-new" } });
  const models = screen.getByText("Models and daily limit").closest("details")!;
  // The empty status is there before the answer, so a screen reader hears the change.
  const live = [...screen.getByRole("button", { name: "Save" }).closest("form")!.querySelectorAll('[role="status"]')];
  expect(models.open).toBe(false);
  expect(shown).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const result = await screen.findByText(`Saved. ${WORKS.message}`);
  expect(live).toContain(result);
  // The page scrolls in an effect, which can run after the text is there.
  await waitFor(() => expect(shown.at(-1)).toMatch(/^Save.*The key works\.Chat with an employee$/));
  expect(models.open).toBe(false);
  fireEvent.click(await provider(/xAI/));
  expect(models.open).toBe(true);
});

it("makes Home the main button when there is no employee to chat with", async () => {
  api(none, { "/anthropic": () => Response.json({ ok: true, check: WORKS }), "/settings": () => Response.json({ ok: true, settings: anthropic }) });
  panel(true, undefined, vi.fn());
  fireEvent.change(await screen.findByLabelText("AI key"), { target: { value: "sk-new" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("button", { name: "Go on at Home" });
  expect(["Go on at Home", "Save"].map(isMain)).toEqual([true, false]);
});

it("saves nothing when the provider refuses the key, and keeps the text to correct it", async () => {
  const writes = api(none, { "/anthropic": () => Response.json({ ok: false, error: "The Anthropic account has no credit. This key is not saved." }, { status: 400 }) });
  panel(true, vi.fn(), vi.fn());
  fireEvent.change(await screen.findByLabelText("AI key"), { target: { value: "sk-empty" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toBe("The Anthropic account has no credit. This key is not saved.");
  expect(writes.map((write) => write.path)).toEqual(["/anthropic"]);
  expect(field("AI key").value).toBe("sk-empty");
  expect(details().open).toBe(true);
  expect(isMain("Save")).toBe(true);
  expect(screen.queryByRole("button", { name: /Chat with|Go on|Remove/ })).toBeNull();
});

it("says that the check is still open when the provider is busy, and goes on after a later test", async () => {
  const busy = "Anthropic is busy, or the account reached its limit. Try again in a minute.";
  api(none, {
    "/anthropic": () => Response.json({ ok: true, check: { ok: false, open: true, message: busy } }),
    "/settings": () => Response.json({ ok: true, settings: anthropic }),
    "/test": () => Response.json(WORKS),
  });
  panel(true, vi.fn(), vi.fn());
  fireEvent.change(await screen.findByLabelText("AI key"), { target: { value: "sk-new" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByText(`Saved, but the check is still open. ${busy} To check again, press Test.`)).getAttribute("role")).toBe("status");
  expect(screen.queryByRole("button", { name: /Chat with|Go on/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Test" }));
  await screen.findByText(WORKS.message);
  expect(isMain("Chat with an employee")).toBe(true);
});

it("shows three steps with the pages of the chosen provider, and what protects the company", async () => {
  api(none);
  panel(true);
  expect((await provider(/Anthropic.*A good first choice/) as HTMLInputElement).checked).toBe(true);
  const links = () => [...details().querySelectorAll("li a")].map((link) => link.getAttribute("href"));
  expect(links()).toEqual(["https://platform.claude.com/", "https://platform.claude.com/spending/billing", "https://platform.claude.com/keys/api-keys"]);
  expect(screen.getByText("A ChatGPT or Claude subscription is not an AI key, and it does not pay for one.")).toBeTruthy();
  expect(screen.getByText(/at most 300 replies a day/)).toBeTruthy();
  fireEvent.click(await provider(/Google Gemini/));
  expect(links()[1]).toBe("https://aistudio.google.com/billing");
  expect(screen.getByText(/Without billing, people at Google may read your messages/)).toBeTruthy();
});

it("copies a message for the person who manages the AI account, and shows it when the browser refuses", async () => {
  api(none);
  const writeText = vi.fn(async (_text: string) => undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  panel(true);
  const copy = await screen.findByRole("button", { name: "Copy a message for that person" });
  fireEvent.change(field("AI key"), { target: { value: "sk-typed" } });
  fireEvent.click(copy);
  await screen.findByText("Copied. Send it to that person.");
  const message = writeText.mock.calls[0]![0];
  for (const part of ["1. Open an account", "2. Add credit", "3. Make a key", "https://platform.claude.com/keys/api-keys", "password manager", "as an admin", "Never send the key by email or chat."]) expect(message).toContain(part);
  expect(message).not.toMatch(/sk-typed|owner@example|ws_/);
  writeText.mockRejectedValueOnce(new Error("denied"));
  fireEvent.click(copy);
  expect((await screen.findByLabelText<HTMLTextAreaElement>(/could not be copied/)).value).toBe(message);
});

it("shows a stored key as saved when the choice after it is refused", async () => {
  const writes = api(none, {
    "/anthropic": () => Response.json({ ok: true, check: WORKS }),
    "/settings": () => Response.json({ ok: false, error: "Check the model name." }, { status: 400 }),
  });
  panel(true);
  fireEvent.change(await screen.findByLabelText("AI key"), { target: { value: "sk-new-9876" } });
  fireEvent.change(field("Model for replies"), { target: { value: "claude sonnet" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Check the model name.");
  expect(field("AI key").value).toBe("");
  expect(field("AI key").placeholder).toBe("Saved. Ends in 9876");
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
  await screen.findByLabelText("AI key");
  expect(chat()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Saved.");
  fireEvent.click(screen.getByRole("button", { name: "Chat with an employee" }));
  expect(onChat).toHaveBeenCalledOnce();
  view.unmount();
  panel(true);
  await screen.findByLabelText("AI key");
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
  expect(await provider(/Anthropic.*In use/)).toBeTruthy();
  fireEvent.click(await provider(/OpenRouter/));
  expect(field("Model for replies").value).toBe("anthropic/claude-sonnet-5.6");
  expect(screen.queryByRole("button", { name: "Remove key" })).toBeNull();
  fireEvent.click(await provider(/OpenCode/));
  expect(field("Model for replies").value).toBe("glm-5.3");
  expect(screen.getByText(/Its Claude, GPT and Gemini models do not work here/)).toBeTruthy();
  fireEvent.click(await provider(/xAI/));
  fireEvent.change(field("AI key"), { target: { value: "xai-key" } });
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
  // The server names the person who invited this member, and that wins over the list of the page.
  api({ ...seen, managers: ["boss@example.test"] });
  const view = panel(false);
  expect(await screen.findByText(/uses Anthropic \(claude-sonnet-5-6\)\. 12 of 300 AI replies are used today\. To change this, ask boss@example\.test\./)).toBeTruthy();
  expect(view.container.querySelectorAll("input, select, button")).toHaveLength(0);
});
