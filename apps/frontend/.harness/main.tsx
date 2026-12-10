import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import "../src/styles.css";
import { RemoteAccessView } from "../src/components/RemoteAccessView";
import { COMPUTER_FIXTURE_SCOPE, sharedComputerFixture } from "../src/shared-computer-fixtures";

const mode = new URLSearchParams(location.search).get("mode") ?? "full";
const shared = sharedComputerFixture();
shared.state.sessions = [{ ...shared.session, state: "running", canStop: true, contract: { ...shared.session.contract, expiresAt: Date.now() + 600000 } }];
const paired = [
  { machineId: "m_1", hostname: "studio-mac", platform: "darwin-arm64", daemonVersion: "1.2.3", harnesses: ["claude", "codex"], status: "idle", lastHeartbeat: Date.now() - 90000 },
  { machineId: "m_2", hostname: "build-linux", platform: "linux-x64", daemonVersion: "1.2.3", harnesses: [], status: "offline", lastHeartbeat: Date.now() - 7200000 },
];
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (mode === "loading") return new Promise(() => {});
  if (url.startsWith("/api/whoami")) return json({ agent: "owner" });
  if (url.startsWith("/api/computers")) {
    if (mode === "failed") return new Response(null, { status: 500 });
    return json({ computers: mode === "empty" ? [] : paired });
  }
  if (url === "/api/custom-agents") return json({ agents: mode === "empty" ? [] : [{ id: "agent_1", name: "Ada" }] });
  if (url.includes("/browser-profiles")) return json({ ok: true, profiles: [{ origin: "https://portal.example.com", revision: 2, updatedAt: Date.now() - 3600000 }] });
  if (url === "/api/collaboration/rooms") return json({ rooms: mode === "empty" ? [] : [{ roomId: COMPUTER_FIXTURE_SCOPE.roomId, title: "Ops room" }] });
  if (url.includes("/api/shared-computers/state")) return json(shared.state);
  return new Response(null, { status: 404 });
}) as typeof fetch;
createRoot(document.getElementById("root")!).render(<><Toaster /><RemoteAccessView workspaceId={COMPUTER_FIXTURE_SCOPE.workspaceId} actorId={COMPUTER_FIXTURE_SCOPE.actorId} /></>);
