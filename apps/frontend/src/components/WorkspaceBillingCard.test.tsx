// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { WorkspaceBilling } from "@shiba/shared";
import { WorkspaceBillingCard } from "./WorkspaceBillingCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function billing(overrides: Partial<WorkspaceBilling> = {}): WorkspaceBilling {
  return {
    enabled: true, missing: [], mode: "test", creditedUsd: 25, spentUsd: 5.5, pendingUsd: 0, balanceUsd: 19.5, exhausted: false,
    hasCustomer: true, since: Date.UTC(2026, 10, 1), limits: { minUsd: 5, maxUsd: 500 },
    topUps: [{ id: "cs_1", amountUsd: 25, status: "succeeded", createdAt: Date.UTC(2026, 10, 2), settledAt: Date.UTC(2026, 10, 2) }],
    ...overrides,
  };
}

function stub(body: unknown, redirect = "https://checkout.stripe.com/c/pay/cs_2") {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return url.includes("/checkout") || url.includes("/portal") ? Response.json({ url: redirect }) : Response.json(body);
  }));
  return calls;
}

it("shows the balance, what was added and used, and recent top-ups", async () => {
  stub({ billing: billing() });
  render(<WorkspaceBillingCard sessionId="s" sessionApiAvailable={false} />);
  expect(await screen.findByText("$19.50")).toBeTruthy();
  expect(screen.getByText(/\$25\.00 added · \$5\.50 used/)).toBeTruthy();
  expect(screen.getByText("Stripe test mode")).toBeTruthy();
  expect(screen.getByText("Paid")).toBeTruthy();
});

it("sends the chosen amount to Checkout and opens the Stripe URL", async () => {
  const calls = stub({ billing: billing() });
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign, search: "" });
  render(<WorkspaceBillingCard sessionId="room 1" sessionApiAvailable />);
  fireEvent.click(await screen.findByRole("button", { name: "$100" }));
  fireEvent.click(screen.getByRole("button", { name: "Add $100" }));
  await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_2"));
  const checkout = calls.find((call) => call.url.startsWith("/api/billing/checkout"))!;
  expect(checkout.url).toBe("/api/billing/checkout?session=room%201");
  expect(JSON.parse(String(checkout.init?.body))).toEqual({ amountUsd: 100 });
});

it("blocks amounts outside the allowed range", async () => {
  stub({ billing: billing() });
  render(<WorkspaceBillingCard sessionId="s" sessionApiAvailable={false} />);
  fireEvent.change(await screen.findByLabelText("Custom amount in dollars"), { target: { value: "3" } });
  expect((screen.getByRole("button", { name: "Add credits" }) as HTMLButtonElement).disabled).toBe(true);
});

it("warns when credits are spent and disables the portal before a first purchase", async () => {
  stub({ billing: billing({ exhausted: true, balanceUsd: -0.4, hasCustomer: false, topUps: [] }) });
  render(<WorkspaceBillingCard sessionId="s" sessionApiAvailable={false} />);
  expect((await screen.findByRole("alert")).textContent).toMatch(/Out of credits/);
  expect((screen.getByRole("button", { name: "Manage billing" }) as HTMLButtonElement).disabled).toBe(true);
});

it("explains which Worker secrets turn billing on when it is off", async () => {
  stub({ billing: billing({ enabled: false, missing: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"], mode: null }) });
  render(<WorkspaceBillingCard sessionId="s" sessionApiAvailable={false} />);
  expect(await screen.findByText(/Billing is off on this deployment/)).toBeTruthy();
  expect(screen.getByText("STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET")).toBeTruthy();
});

it("renders nothing when the route returns no billing payload", async () => {
  stub({ days: [] });
  const { container } = render(<WorkspaceBillingCard sessionId="s" sessionApiAvailable={false} />);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(container.textContent).toBe("");
});

it("keeps personal billing free of the plan section", async () => {
  stub({ billing: billing() });
  render(<WorkspaceBillingCard sessionId="s" sessionApiAvailable={false} />);
  expect(await screen.findByText("$19.50")).toBeTruthy();
  expect(screen.queryByText("Plan")).toBeNull();
});

it("starts a trial for a team workspace with no plan and reloads billing", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.startsWith("/api/billing/plan/trial")) {
      return Response.json({ plan: { plan: "trial", status: "trialing", maxPeople: 3, monthlyCreditUsd: 5, periodEnd: Date.UTC(2027, 0, 2) } });
    }
    return Response.json({ billing: billing({ plan: null }) });
  }));
  render(<WorkspaceBillingCard sessionId="" sessionApiAvailable={false} workspaceId="org 1" />);
  expect(await screen.findByText(/no plan yet/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Start 14-day trial" }));
  await vi.waitFor(() => expect(calls.some((call) => call.url.startsWith("/api/billing/plan/trial"))).toBe(true));
  const trial = calls.find((call) => call.url.startsWith("/api/billing/plan/trial"));
  expect(trial?.url).toBe("/api/billing/plan/trial?workspace=org%201");
  // The Worker lets an invited owner through only when every request names the workspace in this header.
  for (const call of calls) expect(new Headers(call.init?.headers).get("X-Shiba-Workspace")).toBe("org 1");
  expect(trial?.init?.method).toBe("POST");
  expect(JSON.parse(String(trial?.init?.body))).toEqual({});
  await vi.waitFor(() => expect(calls.filter((call) => call.url.startsWith("/api/billing?")).length).toBe(2));
});

it("sends the chosen paid plan to Checkout and opens the Stripe URL", async () => {
  const calls = stub({ billing: billing({ plan: null }) });
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign, search: "" });
  render(<WorkspaceBillingCard sessionId="" sessionApiAvailable={false} workspaceId="org1" />);
  fireEvent.click(await screen.findByRole("button", { name: "Choose Business" }));
  await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_2"));
  const checkout = calls.find((call) => call.url.startsWith("/api/billing/plan/checkout"));
  expect(checkout?.url).toBe("/api/billing/plan/checkout?workspace=org1");
  expect(JSON.parse(String(checkout?.init?.body))).toEqual({ plan: "business" });
});

it("shows an active plan with its people limit and points to Manage billing", async () => {
  stub({ billing: billing({ plan: { plan: "business", status: "active", maxPeople: 15, monthlyCreditUsd: 40, periodEnd: Date.UTC(2027, 0, 15) } }) });
  render(<WorkspaceBillingCard sessionId="" sessionApiAvailable={false} workspaceId="org1" />);
  expect(await screen.findByText("Business")).toBeTruthy();
  expect(screen.getByText("Active")).toBeTruthy();
  expect(screen.getByText(/Up to 15 people · \$40\.00 credits each month/)).toBeTruthy();
  expect(screen.getByText(/use Manage billing/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Choose / })).toBeNull();
});

it("stays away from the page of the AI key until a team has a plan, credits or a payment", async () => {
  const empty = { creditedUsd: 0, spentUsd: 0, balanceUsd: 0, exhausted: true, hasCustomer: false, since: null, topUps: [], plan: null };
  const card = <WorkspaceBillingCard sessionId="" sessionApiAvailable={false} workspaceId="org1" hideUntilUsed />;
  for (const unused of [billing(empty), billing({ ...empty, enabled: false, exhausted: false, mode: null, missing: ["STRIPE_SECRET_KEY"], plan: undefined })]) {
    stub({ billing: unused });
    const view = render(card);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve));
    expect(view.container.textContent).toBe("");
    view.unmount();
  }
  const trial = { plan: "trial", status: "trialing", maxPeople: 3, monthlyCreditUsd: 5, periodEnd: null } as const;
  for (const used of [{ plan: trial }, { creditedUsd: 5 }, { spentUsd: 1 }, { hasCustomer: true }, { topUps: billing().topUps }]) {
    stub({ billing: billing({ ...empty, ...used }) });
    const view = render(card);
    expect(await screen.findByText("Workspace credits")).toBeTruthy();
    view.unmount();
  }
});
