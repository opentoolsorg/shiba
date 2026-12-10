// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Card } from "./Card";
import { PageShell } from "./PageShell";
import { Section } from "./Section";
import { ListSkeleton, PageSkeleton } from "./Skeleton";
import { ViewHeader } from "./ViewChrome";

afterEach(cleanup);

test("PageShell keeps the header fixed and gives the body its own single scroller", () => {
  render(
    <PageShell header={<ViewHeader section="Agents" />} aside={<p>Details</p>} asideLabel="Agent details" bodyLabel="Agents">
      <p>Body</p>
    </PageShell>,
  );
  const body = screen.getByRole("region", { name: "Agents" });
  expect(body.className).toContain("overflow-y-auto");
  expect(body.className).toContain("min-h-0");
  expect(within(body).getByText("Body")).toBeTruthy();
  expect(body.contains(screen.getByRole("banner"))).toBe(false);
  expect(within(screen.getByRole("complementary", { name: "Agent details" })).getByText("Details")).toBeTruthy();
});

test("ViewHeader keeps children as actions and adds actions, description and tabs slots", () => {
  render(
    <ViewHeader section="Skills" actions={<button type="button">New skill</button>} description="Reusable instructions." tabs={<div role="tablist" aria-label="Skill sections" />}>
      <button type="button">Import</button>
    </ViewHeader>,
  );
  const header = screen.getByRole("banner");
  expect(within(header).getByRole("button", { name: "New skill" })).toBeTruthy();
  expect(within(header).getByRole("button", { name: "Import" })).toBeTruthy();
  expect(within(header).getByText("Reusable instructions.")).toBeTruthy();
  expect(within(header).getByRole("tablist", { name: "Skill sections" })).toBeTruthy();
});

test("ViewHeader crumbs override the default trail", () => {
  render(<ViewHeader section="Extensions" crumbs={["Personal", "Extensions", "MCP servers"]} />);
  expect(screen.getByText("MCP servers").getAttribute("aria-current")).toBe("page");
});

test("Section is a region named by its heading at the requested level", () => {
  render(
    <Section title="Connected apps" description="Apps your agents can use." actions={<button type="button">Connect</button>} headingLevel={3}>
      <p>List</p>
    </Section>,
  );
  const section = screen.getByRole("region", { name: "Connected apps" });
  expect(within(section).getByRole("heading", { level: 3, name: "Connected apps" })).toBeTruthy();
  expect(within(section).getByText("Apps your agents can use.")).toBeTruthy();
  expect(within(section).getByRole("button", { name: "Connect" })).toBeTruthy();
});

test("Card renders header, body and footer slots without a shadow-sm", () => {
  const { container } = render(<Card header={<span>Usage</span>} footer={<button type="button">View all</button>}>42 runs</Card>);
  const card = container.firstElementChild as HTMLElement;
  expect(card.className).not.toMatch(/shadow/);
  expect(within(card).getByText("Usage")).toBeTruthy();
  expect(within(card).getByText("42 runs")).toBeTruthy();
  expect(within(card).getByRole("button", { name: "View all" })).toBeTruthy();
});

test("skeletons announce a busy status and hide their placeholder shapes", () => {
  render(
    <>
      <PageSkeleton label="Loading agents" />
      <ListSkeleton rows={2} label="Loading runs" />
    </>,
  );
  for (const name of ["Loading agents", "Loading runs"]) {
    const status = screen.getByRole("status", { name });
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.querySelector("[aria-hidden='true'] .skeleton")).toBeTruthy();
  }
});
