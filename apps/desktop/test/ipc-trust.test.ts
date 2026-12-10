import { describe, expect, it } from "vitest";
import {
  createBundledPageTrust,
  createDashboardTrust,
  createLocalBrowserTrust,
  createQuickPanelTrust,
  createSetupTrust,
  type IpcSenderEvent,
} from "../src/ipc-trust.js";

const ORIGIN = "https://shiba.example.com";
const SETUP = "file:///Applications/Shiba.app/Contents/Resources/app/dist/setup.html";
const LOCAL_BROWSER = "file:///Applications/Shiba.app/Contents/Resources/app/dist/local-browser.html";

const ownWindow: { id: string; mainFrame?: { url: string } } = { id: "own" };
const otherWindow: { id: string; mainFrame?: { url: string } } = { id: "other" };

/** An invoke event as Electron delivers it: the sending frame and its window. */
function eventFrom(
  url: string,
  options: { window?: typeof ownWindow; mainFrame?: boolean } = {},
): IpcSenderEvent {
  const frame = { url };
  const sender = options.window ?? ownWindow;
  sender.mainFrame = frame;
  return {
    senderFrame: options.mainFrame === false ? { url: `${ORIGIN}/subframe` } : frame,
    sender: sender as unknown as IpcSenderEvent["sender"],
  };
}

const dashboard = createDashboardTrust({
  configuredOrigin: () => ORIGIN,
  ownedContents: () => ownWindow,
});
const setup = createSetupTrust({ setupFileUrl: SETUP, ownedContents: () => ownWindow });
const localBrowser = createLocalBrowserTrust({ localBrowserFileUrl: LOCAL_BROWSER, ownedContents: () => ownWindow });

describe("ipc trust", () => {
  it("accepts the shell's own window on its main frame at the configured origin", () => {
    expect(dashboard(eventFrom(`${ORIGIN}/app/`))).toBe(true);
  });

  it("refuses a subframe of the dashboard", () => {
    expect(dashboard(eventFrom(`${ORIGIN}/app/`, { mainFrame: false }))).toBe(false);
  });

  it("refuses another window even with a matching frame url", () => {
    expect(dashboard(eventFrom(`${ORIGIN}/app/`, { window: otherWindow }))).toBe(false);
  });

  it("refuses a foreign origin and a missing frame", () => {
    expect(dashboard(eventFrom("https://evil.example/app/"))).toBe(false);
    expect(dashboard({ senderFrame: null, sender: { mainFrame: null } })).toBe(false);
    expect(dashboard({ senderFrame: { url: `${ORIGIN}/app/` }, sender: null })).toBe(false);
    expect(
      dashboard({ senderFrame: { url: `${ORIGIN}/app/` }, sender: { mainFrame: null } }),
    ).toBe(false);
  });

  it("accepts only the setup page, from the own window's main frame", () => {
    expect(setup(eventFrom(SETUP))).toBe(true);
    expect(setup(eventFrom(SETUP, { mainFrame: false }))).toBe(false);
    expect(setup(eventFrom(SETUP, { window: otherWindow }))).toBe(false);
    expect(setup(eventFrom(`${ORIGIN}/dist/setup.html`))).toBe(false);
    expect(dashboard(eventFrom(SETUP))).toBe(false);
  });

  it("accepts local browser controls only from its own bundled main-frame page", () => {
    expect(localBrowser(eventFrom(LOCAL_BROWSER))).toBe(true);
    expect(localBrowser(eventFrom(`${LOCAL_BROWSER}?unexpected=1`))).toBe(true);
    expect(localBrowser(eventFrom(LOCAL_BROWSER, { mainFrame: false }))).toBe(false);
    expect(localBrowser(eventFrom(LOCAL_BROWSER, { window: otherWindow }))).toBe(false);
    expect(localBrowser(eventFrom("file:///tmp/local-browser.html"))).toBe(false);
    expect(localBrowser(eventFrom(`${ORIGIN}/app/`))).toBe(false);
  });

  it("follows the window the shell last created", () => {
    let current: unknown = ownWindow;
    const trust = createDashboardTrust({
      configuredOrigin: () => ORIGIN,
      ownedContents: () => current,
    });
    expect(trust(eventFrom(`${ORIGIN}/app/`))).toBe(true);
    current = otherWindow;
    expect(trust(eventFrom(`${ORIGIN}/app/`))).toBe(false);
    expect(trust(eventFrom(`${ORIGIN}/app/`, { window: otherWindow }))).toBe(true);
  });

  it("accepts panel calls only from the panel window's main frame on the panel path", () => {
    const panelWindow: typeof ownWindow = { id: "panel" };
    const panel = createQuickPanelTrust({
      configuredOrigin: () => ORIGIN,
      ownedContents: () => panelWindow,
      panelPath: "/quick-panel/",
    });
    expect(panel(eventFrom(`${ORIGIN}/quick-panel/`, { window: panelWindow }))).toBe(true);
    expect(panel(eventFrom(`${ORIGIN}/quick-panel/`, { window: panelWindow, mainFrame: false }))).toBe(false);
    expect(panel(eventFrom(`${ORIGIN}/quick-panel/`))).toBe(false);
    expect(panel(eventFrom(`${ORIGIN}/app/`, { window: panelWindow }))).toBe(false);
    expect(panel(eventFrom("https://evil.example/quick-panel/", { window: panelWindow }))).toBe(false);
    expect(dashboard(eventFrom(`${ORIGIN}/quick-panel/`, { window: panelWindow }))).toBe(false);
  });

  it("accepts a bundled page only from its own window and file", () => {
    const capture = createBundledPageTrust({
      pageFileUrl: "file:///Applications/Shiba.app/dist/capture.html",
      ownedContents: () => ownWindow,
    });
    expect(capture(eventFrom("file:///Applications/Shiba.app/dist/capture.html"))).toBe(true);
    expect(capture(eventFrom("file:///Applications/Shiba.app/dist/capture.html", { window: otherWindow }))).toBe(false);
    expect(capture(eventFrom("file:///tmp/capture.html"))).toBe(false);
    expect(capture(eventFrom(`${ORIGIN}/capture.html`))).toBe(false);
  });

  it("treats an unset origin as matching nothing", () => {
    const trust = createDashboardTrust({ configuredOrigin: () => "", ownedContents: () => ownWindow });
    expect(trust(eventFrom(`${ORIGIN}/app/`))).toBe(false);
  });
});
