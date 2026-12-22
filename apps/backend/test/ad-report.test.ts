import type { AdReportResult, KnowledgeFile } from "@shiba/shared";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import type { JobPrompt } from "../src/jobs/job-model.js";
import { runAdReport } from "../src/jobs/data/ad-report.js";
import { DataTable } from "../src/jobs/data/data-table-do.js";
import { fakeSqlStorage } from "./fixtures/do-sql-storage.js";

const days = (count: number, line: (day: string, index: number) => string) =>
  Array.from({ length: count }, (_, index) => line(`2026-12-${String(index + 1).padStart(2, "0")}`, index)).join("\n");

/** Google Ads puts two title lines above the headers and a total row at the end. */
const google = `Campaign report
"December 1, 2026 - December 14, 2026"
Day,Campaign,Currency code,Cost,Impr.,Clicks,Conversions
${days(14, (day, index) => `${day},Brand,USD,${index < 7 ? "10.10" : "20.20"},1000,50,${index < 7 ? 2 : 1}\n${day},Search,USD,5.00,"2,000",10,0`)}
Total: Account,,,--,,,
`;
const meta = `Campaign name,Day,Amount spent (INR),Link clicks\n${days(9, (day) => `Diwali sale,${day},1500,30`)}\n`;

function report(csv: string, period: 7 | 14 | 30, summary = "No words 999.") {
  const values = new Map<string, unknown>();
  const storage = {
    ...fakeSqlStorage(new DatabaseSync(":memory:")),
    get: async (key: string) => values.get(key),
    put: async (key: string, value: unknown) => void values.set(key, value),
    setAlarm: async () => {},
  };
  const env = { FILES: { get: async () => ({ arrayBuffer: async () => new TextEncoder().encode(csv).buffer }) } } as unknown as Env;
  const table = new DataTable({ storage } as unknown as DurableObjectState, env);
  env.DataTable = { getByName: () => table } as unknown as Env["DataTable"];
  const model = vi.fn(async (_prompt: JobPrompt) => JSON.stringify({ summary }));
  const file = { id: "file_a", workspaceId: "self-hosted", name: "ads.csv", mime: "text/csv", size: 1, sha256: "a", updatedAt: 1 } as KnowledgeFile;
  const run: Promise<AdReportResult> = runAdReport({ env, file, r2Key: "k", days: period, model, workspaceGuidance: "" });
  return { run, model };
}

describe("ad report job", () => {
  it("compares the last days with the days before, for the account and each campaign", async () => {
    const words = "Spend rose 66.89% to 176.4 USD. Look at Brand: each result now costs 20.2.";
    const { run, model } = report(google, 7, words);
    expect(await run).toMatchObject({
      currency: "USD",
      period: { from: "2026-12-08", to: "2026-12-14" },
      previous: { from: "2026-12-01", to: "2026-12-07" },
      total: { now: { spend: 176.4, impressions: 21000, clicks: 420, results: 7, revenue: null }, before: { spend: 105.7, results: 14 } },
      campaigns: [
        { name: "Brand", now: { spend: 141.4, results: 7 }, before: { spend: 70.7, results: 14 } },
        { name: "Search", now: { spend: 35, results: 0 }, before: { spend: 35, results: 0 } },
      ],
      summary: words,
    });
    expect(model).toHaveBeenCalledOnce();
  });

  it("does not compare with days that the file does not have, and drops an unproven summary", async () => {
    const result = await report(meta, 7, "Spend rose 12%.").run;
    expect(result).toMatchObject({
      currency: "INR",
      previous: null,
      total: { now: { spend: 10500, clicks: 210, results: null, impressions: null }, before: null },
      summary: null,
    });
    expect(result.notes).toEqual([
      "The file starts on 2026-12-01, so there are not enough earlier days to compare with. Export at least 14 days.",
      "The file has no results or conversions column, so there is no cost for each result.",
    ]);
  });

  it.each([
    ["Client,Amount\nAcme,$5\n", "needs a day, a campaign and a spend column"],
    ["Day,Campaign,Currency,Cost\n2026-12-01,A,USD,5\n2026-12-02,B,EUR,6\n", "more than one currency"],
    ["Day,Campaign,Cost\n2026-12-01,A,5\n2026-12-01,B,6\n", "one date only"],
  ])("refuses a file it cannot report on: %j", async (csv, reason) => {
    await expect(report(csv, 7).run).rejects.toThrow(reason);
  });
});
