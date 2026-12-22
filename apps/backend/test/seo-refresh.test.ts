import type { KnowledgeFile } from "@shiba/shared";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { DataTable } from "../src/jobs/data/data-table-do.js";
import { runSeoRefresh } from "../src/jobs/seo/seo-refresh.js";
import { fakeSqlStorage } from "./fixtures/do-sql-storage.js";

function refresh(csv: string) {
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
  const file = { id: "file_a", workspaceId: "self-hosted", name: "Pages.csv", mime: "text/csv", size: 1, sha256: "a", updatedAt: 1 } as KnowledgeFile;
  return runSeoRefresh({ env, file, r2Key: "k" });
}

const compare = `Top pages,Last 28 days Clicks,Previous 28 days Clicks,Last 28 days Impressions,Previous 28 days Impressions,Last 28 days CTR,Previous 28 days CTR,Last 28 days Position,Previous 28 days Position
https://shop.test/a,40,100,900,1000,4.4%,10%,8.2,3.1
https://shop.test/b,90,20,900,300,10%,6.7%,2,5
https://shop.test/c,0,150,0,2000,0%,7.5%,0,4.5
`;

describe("SEO refresh job", () => {
  it("lists the pages that lost clicks, with the largest loss first", async () => {
    const result = await refresh(compare);
    expect(result).toMatchObject({
      kind: "seo_refresh", periods: { now: "Last 28 days", before: "Previous 28 days" },
      pages: [
        { url: "https://shop.test/c", now: { clicks: 0, impressions: 0, position: null }, before: { clicks: 150, impressions: 2000, position: 4.5 } },
        { url: "https://shop.test/a", now: { clicks: 40, impressions: 900, position: 8.2 }, before: { clicks: 100, impressions: 1000, position: 3.1 } },
      ],
    });
  });

  it.each([
    ["11/1/26 - 11/30/26", "10/1/26 - 10/31/26", "11/1/26 - 11/30/26"],
    ["10/1/26 - 10/31/26", "11/1/26 - 11/30/26", "11/1/26 - 11/30/26"],
    ["2026-10-01 - 2026-10-31", "2026-11-01 - 2026-11-30", "2026-11-01 - 2026-11-30"],
    // The month can be first or second here, so the order of the file decides.
    ["2/3/26 - 2/9/26", "3/2/26 - 3/8/26", "2/3/26 - 2/9/26"],
  ])("finds the newer of two date ranges: %s and %s", async (first, second, newer) => {
    const [a, b] = first === newer ? ["5,9", "9,5"] : ["9,5", "5,9"];
    const result = await refresh(`Top pages,${first} Clicks,${second} Clicks\nhttps://shop.test/a,${a}\nhttps://shop.test/b,${b}\n`);
    expect(result.pages).toEqual([
      { url: "https://shop.test/a", now: { clicks: 5, impressions: null, position: null }, before: { clicks: 9, impressions: null, position: null } },
    ]);
    expect(result.periods?.now).toBe(newer);
  });

  it("lists pages close to the top when the export has one period, and says what to export", async () => {
    const result = await refresh("Top pages,Clicks,Impressions,CTR,Position\nhttps://shop.test/a,5,100,5%,2\nhttps://shop.test/b,5,500,1%,9\nhttps://shop.test/c,5,900,1%,12.5\nhttps://shop.test/d,0,9000,0%,60\n");
    expect(result.periods).toBeNull();
    expect(result.pages.map((page) => page.url)).toEqual(["https://shop.test/c", "https://shop.test/b"]);
    expect(result.notes.join(" ")).toContain("Turn on Compare in Search Console");
  });

  it("does not mix numbers of other periods, and leaves out an address that the table cuts", async () => {
    const long = `https://shop.test/${"a".repeat(600)}`;
    const result = await refresh(`Page,Last 7 days Clicks,Previous 7 days Clicks,Last 28 days Impressions,Previous 28 days Impressions\nhttps://shop.test/a,1,5,100,200\n${long},1,9,100,200\n`);
    expect(result.pages).toEqual([
      { url: "https://shop.test/a", now: { clicks: 1, impressions: null, position: null }, before: { clicks: 5, impressions: null, position: null } },
    ]);
    expect(result.notes).toContain("Shiba left out pages with an address of 500 characters or more.");
  });

  it("shows the first 25 pages and says how many there are", async () => {
    const lines = Array.from({ length: 30 }, (_, index) => `https://shop.test/${index},1,${index + 2}`).join("\n");
    const result = await refresh(`Page,Last 7 days Clicks,Previous 7 days Clicks\n${lines}\n`);
    expect(result.pages).toHaveLength(25);
    expect(result.pages[0]!.url).toBe("https://shop.test/29");
    expect(result.notes).toContain("The list shows the first 25 of 30 pages.");
    const long = Array.from(
      { length: 5 },
      (_, index) => `https://shop.test/${index}${"a".repeat(600)},1,99`,
    ).join("\n");
    const filled = await refresh(
      `Page,Last 7 days Clicks,Previous 7 days Clicks\n${long}\n${lines}\n`,
    );
    expect(filled.pages).toHaveLength(25);
    expect(filled.notes).toContain("The list shows the first 25 of 30 pages.");
  });

  it.each([
    ["Top queries,Clicks,Impressions,CTR,Position\nwool coat,5,100,5%,2\n", "lists search phrases, not pages"],
    ["Client,Amount\nAcme,5\n", "needs a page column and a clicks column"],
    ["Page,Clicks\nhttps://shop.test/a,5\n", "needs clicks, impressions and position"],
  ])("refuses a file it cannot use: %j", async (csv, reason) => {
    await expect(refresh(csv)).rejects.toThrow(reason);
  });
});
