// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CustomApiIntegration } from "@shiba/shared";
import { CustomApisView } from "./CustomApisView";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const api: CustomApiIntegration = {
  id: "capi_0123456789abcdef01234567", name: "Status", baseUrl: "https://status.example.com", authScheme: "bearer", authConfig: {},
  credential: { configured: true, last4: "wxyz" }, generation: 1, createdAt: 1, updatedAt: 1,
  operations: [
    { id: "op_0123456789abcdef", key: "get_status", method: "GET", pathTemplate: "/status/{service}", description: "Read one service",
      paramsSchema: { type: "object", properties: { service: { type: "string" } }, required: ["service"] }, effect: "read",
      toolName: "capi_0123456789ab_get_status", capabilityId: "api:custom:capi_0123456789abcdef01234567:op_0123456789abcdef", version: "v1" },
    { id: "op_fedcba9876543210", key: "open_incident", method: "POST", pathTemplate: "/incidents", description: "Open an incident",
      paramsSchema: { type: "object", properties: {} }, effect: "write",
      toolName: "capi_0123456789ab_open_incident", capabilityId: "api:custom:capi_0123456789abcdef01234567:op_fedcba9876543210", version: "v1" },
  ],
};

describe("Custom APIs", () => {
  it("explains how to turn the feature on when the deployment has it off", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ enabled: false, canManage: false, apis: [] })));
    render(<CustomApisView />);
    expect(await screen.findByText(/SHIBA_CUSTOM_API=1/)).toBeTruthy();
  });

  it("tests a GET only after showing the exact request, and offers no Test for writes", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/custom-apis") return Response.json({ enabled: true, canManage: true, apis: [api] });
      if (path === "/api/custom-agents") return Response.json({ agents: [] });
      if (path.endsWith("/test")) {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        bodies.push(body);
        return body.confirm
          ? Response.json({ status: "succeeded", result: { status: 200, truncated: false, contentType: "application/json", body: { untrusted: '{"up":true}' } } })
          : Response.json({ status: "preview", confirm: "digest-1", request: { method: "GET", url: "https://status.example.com/status/web", auth: "Shiba adds the saved token as Authorization: Bearer." } });
      }
      return Response.json({ error: "Unexpected" }, { status: 404 });
    }));
    render(<CustomApisView />);
    expect(await screen.findByText(/credential ending wxyz/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Test" })).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    fireEvent.change(screen.getByLabelText("Arguments (JSON)"), { target: { value: '{"service":"web"}' } });
    expect((screen.getByRole("button", { name: "Send this request" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Show the request" }));
    expect(await screen.findByText("GET https://status.example.com/status/web")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send this request" }));
    await waitFor(() => expect(screen.getByTestId("custom-api-result").textContent).toContain('{"up":true}'));
    expect(bodies).toEqual([
      { operationId: "op_0123456789abcdef", args: { service: "web" } },
      { operationId: "op_0123456789abcdef", args: { service: "web" }, confirm: "digest-1" },
    ]);
  });
});
