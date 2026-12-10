#!/usr/bin/env node
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SUPPORTED_FEATURES, runIdForApproval, pickVerifyApproval, pollCodingRunComplete, pollReviewRoundTerminal, approveMockPublication } from "./journey-lib.ts";
import { openAppView, openEmployeeThread, selectRepositoryTask } from "./composer-target.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const verifyDir = process.env.VERIFY_DIR || join(root, ".verify");
const port = existsSync(join(verifyDir, "port"))
  ? readFileSync(join(verifyDir, "port"), "utf8").trim()
  : process.env.PORT || "8788";
let feature = process.argv.includes("--feature")
  ? process.argv[process.argv.indexOf("--feature") + 1]
  : "task-submit-and-approval";
if (feature === "core-loop-mock") feature = "review-findings";
if (!SUPPORTED_FEATURES.has(feature)) {
  console.error(`verify-shiba drive: unknown feature "${feature}"`);
  process.exit(2);
}
const url = `http://127.0.0.1:${port}/app/`;
const outDir = join(verifyDir, "drive");
mkdirSync(outDir, { recursive: true });

function dockerIds() {
  try {
    return execSync("docker ps -aq", { encoding: "utf8" }).trim().split("\n").filter(Boolean);
  } catch {
    return null;
  }
}

const headless = process.env.VERIFY_HEADLESS !== "0";
const navigationTimeout = Number(process.env.VERIFY_DRIVE_TIMEOUT_MS || 60_000);
const before = dockerIds();
const browser = await chromium.launch({
  headless,
  ...(process.env.VERIFY_BROWSER_EXECUTABLE_PATH
    ? { executablePath: process.env.VERIFY_BROWSER_EXECUTABLE_PATH }
    : {}),
});
const context = await browser.newContext({ recordHar: { path: join(outDir, "session.har") } });
await context.tracing.start({ screenshots: true, snapshots: true });
const page = await context.newPage();
const shots = [];
async function shot(name) {
  const path = join(outDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  shots.push(path);
}

const rawFeature = process.argv.includes("--feature")
  ? process.argv[process.argv.indexOf("--feature") + 1]
  : "task-submit-and-approval";
const result = {
  feature: rawFeature === "core-loop-mock" ? "core-loop-mock" : feature,
  url,
  githubMode: existsSync(join(verifyDir, "github-mode"))
    ? readFileSync(join(verifyDir, "github-mode"), "utf8").trim()
    : "unknown",
  label: "GitHub mode recorded below",
};
try {
  page.setDefaultTimeout(navigationTimeout);
  page.setDefaultNavigationTimeout(navigationTimeout);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: navigationTimeout });
  const skip = page.getByRole("button", { name: "Skip setup" });
  const work = page.getByRole("navigation", { name: "Workspace areas", exact: true }).getByRole("button", { name: "Chats", exact: true });
  await skip.or(work).first().waitFor({ timeout: 30000 });
  if (await skip.isVisible()) await skip.click();
  await openAppView(page, "Chats");
  await openEmployeeThread(page, "Shiba", "Default Session");
  await selectRepositoryTask(page);
  await shot("01-app");
  await page.getByLabel("Task description").fill("verify-shiba: describe the README in one sentence");
  await page.getByLabel(/^Project:/).click();
  const search = page.getByLabel("Search repositories");
  if (await search.count()) await search.fill("cloudflare/ai-chat");
  await page.getByRole("textbox", { name: "Repository", exact: true }).fill("https://github.com/cloudflare/ai-chat");
  await page.getByTestId("task-composer").getByRole("button", { name: "Use", exact: true }).click();
  const wantsPublishReview =
    feature === "pr-publish" || feature === "review-findings" || feature === "review-lifecycle";
  if (wantsPublishReview) {
    await page.getByRole("button", { name: "Thread configuration" }).click();
    const pr = page.getByRole("menuitemcheckbox", { name: /Create pull request/ });
    if ((await pr.getAttribute("aria-checked")) !== "true") await pr.click();
    const review = page.getByRole("menuitemcheckbox", { name: /Read-only review/ });
    if (await review.count()) {
      if ((await review.getAttribute("aria-checked")) !== "true") await review.click();
    }
  }
  await shot("02-composer-filled");
  const listApprovals = async () =>
    (await (await page.request.get(`http://127.0.0.1:${port}/api/approvals`)).json().catch(() => ({})))
      .approvals ?? [];
  // Pending cards left by earlier runs must not be mistaken for this run's approval.
  const staleIds = (await listApprovals()).map((a) => a.approvalId);
  const useRunsApi =
    process.env.VERIFY_USE_RUNS_API === "1" ||
    process.env.VERIFY_ENABLE_CONTAINERS === "0";
  if (useRunsApi) {
    const commandId = crypto.randomUUID();
    // API-queued fixture runs intentionally stay in the default thread even when
    // composing required opening a fresh employee thread first.
    const queueRes = await page.request.post(`http://127.0.0.1:${port}/api/runs?session=default`, {
      data: {
        repoUrl: "https://github.com/cloudflare/ai-chat",
        task: "verify-shiba: describe the README in one sentence",
        baseBranch: "main",
        harness: "opencode",
        publishPullRequest: wantsPublishReview,
        reviewAfterPublish: feature === "review-findings" || feature === "review-lifecycle",
        commandId,
      },
    });
    if (!queueRes.ok()) {
      throw new Error(`POST /api/runs failed: ${queueRes.status()} ${await queueRes.text()}`);
    }
    const queued = await queueRes.json();
    result.approvalId = queued.approvalId;
    result.approvalInputHash = queued.approvalInputHash;
    if (queued.approvalId) result.codingRunId = runIdForApproval(queued.approvalId);
    result.queuedViaRunsApi = true;
    await page.goto(`${url}?tab=approvals`, { waitUntil: "domcontentloaded" });
  } else {
    await page.getByLabel("Send task").click();
  }
  await shot("03-sent");
  const approve = page.getByRole("button", { name: "Approve" });
  const reject = page.getByRole("button", { name: "Reject" });
  try {
    await approve.first().waitFor({ timeout: 90000 });
  } catch {
    result.approvalVisible = false;
  }
  result.approvalVisible = (await approve.count()) > 0;
  if (result.approvalVisible && !result.approvalId) {
    const mine = pickVerifyApproval(await listApprovals(), staleIds);
    if (mine) {
      result.approvalId = mine.approvalId;
      result.codingRunId = runIdForApproval(mine.approvalId);
    }
  }
  const card = page.locator("text=/read-only review/i");
  result.reviewCopyVisible = (await card.count()) > 0;
  await shot("04-after-send");
  if (feature === "task-submit-and-approval" && result.approvalVisible) {
    await reject.first().click();
    await page.waitForTimeout(1500);
    await shot("05-rejected");
    result.rejected = true;
  }
  const approveRun =
    feature === "sandbox-run-and-diff" ||
    feature === "pr-publish" ||
    feature === "review-findings" ||
    feature === "review-lifecycle";
  if (approveRun) {
    if (result.approvalVisible) {
      // Several cards can be pending; approve the one that states the review.
      const reviewCard = page
        .locator("div")
        .filter({ hasText: /read-only review/i })
        .filter({ has: page.getByRole("button", { name: "Approve" }) })
        .last();
      let approveRes;
      if (process.env.VERIFY_USE_RUNS_API === "1" && result.approvalId) {
        approveRes = await page.request.post(`http://127.0.0.1:${port}/api/approvals`, {
          data: {
            threadKey: "default",
            approvalId: result.approvalId,
            approved: true,
            expectedInputHash: result.approvalInputHash,
          },
        });
        result.approveViaApi = true;
      } else {
        const target = (await reviewCard.count())
          ? reviewCard.getByRole("button", { name: "Approve" })
          : approve.first();
        await target.click();
        result.approveViaApi = false;
      }
      result.approveApiStatus = approveRes?.status();
      if (approveRes && !approveRes.ok()) {
        throw new Error(`POST /api/approvals failed: ${approveRes.status()} ${await approveRes.text()}`);
      }
      result.approved = true;
      await shot("05-approved");
      if (wantsPublishReview && result.githubMode === "mock") {
        await pollCodingRunComplete(port, result.codingRunId, { requirePull: false });
        result.publicationApproval = await approveMockPublication(port, result.codingRunId);
        result.publicationApproveViaApi = true;
      }
      if (feature === "review-findings" || feature === "review-lifecycle") {
        try {
          // Wait before mounting the read-once findings panel; no synthetic chat messages.
          await pollCodingRunComplete(port, result.codingRunId);
          const round = await pollReviewRoundTerminal(port, result.codingRunId);
          result.reviewRound = { roundId: round.roundId, status: round.status, error: round.error ?? null };
          if (round.status !== "posted") throw new Error(`review round ${round.status}: ${round.error ?? "no detail"}`);
          // A legacy ?run= deep link forces Dashboard even with ?tab=diff.
          const diffTarget = new URL("/diff/", url);
          if (useRunsApi) diffTarget.searchParams.set("session", "default");
          await page.goto(diffTarget.href, { waitUntil: "domcontentloaded" });
          await page.getByLabel("Select run for diff inspection").selectOption(result.codingRunId);
          const findings = page.getByTestId("review-findings");
          await findings.waitFor({ timeout: 120_000 });
          result.reviewFindingsVisible = true;
          await shot("06-review-findings");
        } catch (error) {
          result.reviewFindingsVisible = false;
          result.reviewError = error.message;
        }
      } else {
        await page.waitForTimeout(4000);
      }
    }
  }
  if (feature === "review-lifecycle") {
    const findings = page.getByTestId("review-findings");
    if (await findings.count()) {
      const triage = findings.locator("[data-finding-id]").first().getByLabel(/Triage/);
      if (await triage.count()) {
        await triage.selectOption("resolved");
        await shot("06-triage");
        result.triageExercised = true;
      }
    }
    const mergeBtn = page.getByTestId("pr-merge-request");
    if (await mergeBtn.count()) {
      await mergeBtn.click();
      await page.waitForTimeout(1000);
      await shot("07-merge-request");
      result.mergeRequested = true;
    }
  }
  if (feature === "byo-models-ux") {
    const settings = page.getByRole("button", { name: /Settings/i });
    if (await settings.count()) await settings.first().click();
    const modelsNav = page.getByRole("button", { name: "Models" });
    if (await modelsNav.count()) await modelsNav.click();
    await page.getByTestId("model-connections-card").waitFor({ timeout: 15000 });
    await shot("06-models-settings");
    const testBtn = page.getByTestId("test-connection").first();
    if (await testBtn.count()) {
      await testBtn.click();
      await page.waitForTimeout(2000);
      await shot("07-connection-tested");
      result.connectionTestClicked = true;
    }
    const cfg = await page.request.get(`http://127.0.0.1:${port}/api/model-config`);
    writeFileSync(join(outDir, "model-config.json"), await cfg.text());
    result.modelConfigStatus = cfg.status();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const usage = page.getByTestId("run-usage");
    result.runUsageVisible = (await usage.count()) > 0;
    if (result.runUsageVisible) await shot("08-run-usage");
  }
  if (feature === "run-registry-status") {
    await page.goto(`${url}?tab=runs`, { waitUntil: "domcontentloaded" });
    await shot("06-runs");
  }
  if (feature === "phase5-integrations-automations") {
    await page.goto(`${url}?tab=integrations`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("integration-linear").waitFor({ timeout: 30000 });
    await shot("06-integrations-linear");
    const apiBase = `http://127.0.0.1:${port}`;
    const slackVerify = await page.request.post(`${apiBase}/api/integrations/slack/verify`);
    result.slackVerifyStatus = slackVerify.status();
    try {
      result.slackVerify = await slackVerify.json();
    } catch {
      result.slackVerify = null;
    }
    const ghStatus = await page.request.get(`${apiBase}/api/integrations/github/status`);
    result.githubStatus = ghStatus.ok() ? await ghStatus.json() : null;
  }
  if (feature === "captain-subagents") {
    const captain = await page.request.get(`http://127.0.0.1:${port}/api/captains/verify-captain`);
    result.captainStatus = captain.status();
    result.captainBody = await captain.json().catch(() => null);
    await shot("06-captain-snapshot");
    await page.goto(`${url}?tab=diff`, { waitUntil: "domcontentloaded" });
    result.subagentTreeVisible = (await page.getByTestId("subagent-tree").count()) > 0;
    await shot("07-diff-subagent-tree");
  }
  const after = dockerIds();
  result.dockerBefore = before;
  result.dockerAfter = after;
  result.dockerDiffEmpty =
    before !== null && after !== null && before.join() === after.join();
  const runs = await page.request.get(`http://127.0.0.1:${port}/api/runs`);
  result.runsStatus = runs.status();
  writeFileSync(join(outDir, "runs.json"), await runs.text());
  writeFileSync(join(outDir, "result.json"), JSON.stringify(result, null, 2));
  await context.tracing.stop({ path: join(outDir, "trace.zip") });
  await context.close();
} catch (error) {
  result.error = error instanceof Error ? error.message : String(error);
  writeFileSync(join(outDir, "result.json"), JSON.stringify(result, null, 2));
  try { await shot("error"); } catch { /* page may be gone */ }
  try { await context.tracing.stop({ path: join(outDir, "trace.zip") }); } catch { /* already stopped */ }
  try { await context.close(); } catch { /* already closed */ }
  throw error;
} finally {
  await browser.close();
}
