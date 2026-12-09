// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FirstRunSetup, type FirstRunSetupProps, FirstRunThreadGuide, InviteTeamCard } from "./FirstRunFlow";

afterEach(cleanup);

function setup(overrides: Partial<FirstRunSetupProps> = {}) {
  const props: FirstRunSetupProps = {
    step: "employee",
    employees: [],
    onCreateEmployee: vi.fn(async () => {}),
    onUseEmployee: vi.fn(async () => {}),
    employeeName: "Research bot",
    model: { pending: false, error: false, ready: false, label: null },
    connectPanel: <p>Provider list</p>,
    onRecheckModel: vi.fn(),
    onConnectLater: vi.fn(async () => {}),
    onSkip: vi.fn(),
    ...overrides,
  };
  return { props, view: render(<FirstRunSetup {...props} />) };
}

describe("FirstRunSetup", () => {
  it("focuses the step heading and announces the position through it", () => {
    setup();
    const heading = screen.getByRole("heading", { name: "What should your first AI employee help with?" });
    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(heading.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Step 1 of 4");
  });

  it("asks for a choice on submit instead of creating anything", () => {
    const { props } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    expect(screen.getByRole("alert").textContent).toBe("Choose a role or an employee you have, then continue.");
    expect(props.onCreateEmployee).not.toHaveBeenCalled();
  });

  it("creates an employee from a picked role, including roles behind Show more roles", async () => {
    const { props } = setup();
    expect(screen.queryByRole("radio", { name: /^Finance/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more roles" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Finance/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    await waitFor(() => expect(props.onCreateEmployee).toHaveBeenCalledWith("finance"));
  });

  it("continues with an employee the account already has", async () => {
    const { props } = setup({ employees: [{ id: "employee_1", name: "Scout", role: "custom" }] });
    fireEvent.click(screen.getByRole("radio", { name: "Scout" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue with Scout" }));
    await waitFor(() => expect(props.onUseEmployee).toHaveBeenCalledWith("employee_1"));
  });

  it("says how to recover when saving the employee fails", async () => {
    setup({ onCreateEmployee: vi.fn(async () => { throw new Error("Unable to create the employee."); }) });
    fireEvent.click(screen.getByRole("radio", { name: /^Engineering/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Unable to create the employee. Try again, or skip setup for now.");
  });

  it("lets the person skip setup from any step", () => {
    const { props } = setup({ step: "model" });
    fireEvent.click(screen.getByRole("button", { name: "Skip setup" }));
    expect(props.onSkip).toHaveBeenCalledOnce();
  });

  it("shows the model step with live status, the connect panel and Do this later", async () => {
    const { props, view } = setup({ step: "model", model: { pending: true, error: false, ready: false, label: null } });
    const heading = screen.getByRole("heading", { name: "Research bot needs a model to think with" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByRole("status").textContent).toBe("Checking for a connected model…");
    expect(screen.getByText("Provider list")).toBeTruthy();
    view.rerender(<FirstRunSetup {...props} model={{ pending: false, error: true, ready: false, label: null }} />);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(props.onRecheckModel).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Do this later" }));
    await waitFor(() => expect(props.onConnectLater).toHaveBeenCalledOnce());
  });
});

describe("FirstRunThreadGuide", () => {
  it("offers the starter tasks on step 3 and fills the composer without sending", () => {
    const onPickStarter = vi.fn();
    render(<FirstRunThreadGuide step="task" employeeName="Research bot" starterTasks={["Summarize the evidence"]} starterTasksHidden={false} onPickStarter={onPickStarter} onSkip={vi.fn()} />);
    const heading = screen.getByRole("heading", { name: "Give Research bot a first task" });
    expect(document.activeElement).toBe(heading);
    fireEvent.click(screen.getByRole("button", { name: "Summarize the evidence" }));
    expect(onPickStarter).toHaveBeenCalledWith("Summarize the evidence");
  });

  it("hides the starter tasks while the composer holds a draft", () => {
    render(<FirstRunThreadGuide step="task" employeeName="Research bot" starterTasks={["Summarize the evidence"]} starterTasksHidden onPickStarter={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.queryByRole("list", { name: "Starter tasks" })).toBeNull();
  });

  it("explains approval on step 4", () => {
    render(<FirstRunThreadGuide step="result" employeeName="Research bot" starterTasks={["Summarize the evidence"]} starterTasksHidden={false} onPickStarter={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Approve and see the result" })).toBeTruthy();
    expect(screen.getByText(/Nothing runs until you approve it/)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Starter tasks" })).toBeNull();
  });
});

describe("InviteTeamCard", () => {
  it("opens the invite or dismisses the card", () => {
    const onInvite = vi.fn();
    const onDismiss = vi.fn();
    render(<InviteTeamCard onInvite={onInvite} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Invite" }));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onInvite).toHaveBeenCalledOnce();
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
