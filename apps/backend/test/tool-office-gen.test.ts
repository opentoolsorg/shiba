import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { insertFileRecord } from "../src/files/files-store.js";
import { saveOfficeFile } from "../src/tools/office-gen.js";
import { chartTicks } from "../src/tools/office-chart.js";
import { excelDateSerial, formulaProblem } from "../src/tools/office-xlsx.js";
import { fitImage, imageSize } from "../src/tools/office-xml.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const databases: Array<{ close(): void }> = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

function fixture() {
  const { database, sqlite } = customAgentD1({ bare: true });
  databases.push(sqlite);
  for (const name of ["0050_files_notes.sql", "0062_media_generations.sql"]) sqlite.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
  const objects = new Map<string, Uint8Array>();
  const put = vi.fn(async (key: string, bytes: Uint8Array) => { objects.set(key, bytes); return {}; });
  const remove = vi.fn(async (key: string) => { objects.delete(key); });
  const get = vi.fn(async (key: string) => { const bytes = objects.get(key); return bytes ? { arrayBuffer: async () => bytes.slice().buffer } : null; });
  const env = { FILES: { put, delete: remove, get }, AGENT_AUDIT: database } as unknown as Env;
  return { env, sqlite, objects, put };
}
const context = { runId: "chat-1", userId: "alice", workspaceId: "ws" };

/** A 2×1 PNG: signature plus an IHDR chunk is all the writer reads. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
async function storeImage(env: Env, objects: Map<string, Uint8Array>, createdBy = "alice") {
  const key = `files/ws/${crypto.randomUUID()}.png`;
  objects.set(key, PNG);
  const file = await insertFileRecord(env, { workspaceId: "ws", scope: "personal", name: "logo.png", mime: "image/png", size: PNG.byteLength, r2Key: key, sha256: "a".repeat(64), createdBy, ingestionState: "done" });
  return file.id;
}

interface XmlNode { name: string; attributes: Record<string, string>; children: XmlNode[]; text: string }

/** Strict enough well-formedness parser for the writers' output: balanced tags, quoted unique attributes, known entities only. */
function parseXml(source: string): XmlNode {
  const root: XmlNode = { name: "#document", attributes: {}, children: [], text: "" };
  const stack = [root];
  const body = source.replace(/^<\?xml [^?]*\?>\s*/, "");
  const token = /<\/([A-Za-z_][\w.:-]*)\s*>|<([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/y;
  const entity = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;
  while (token.lastIndex < body.length) {
    const at = token.lastIndex;
    const match = token.exec(body);
    if (!match) throw new Error(`Malformed XML at ${at}: ${body.slice(at, at + 40)}`);
    const [, close, open, rawAttributes, selfClosing, text] = match;
    const parent = stack.at(-1)!;
    if (text !== undefined) {
      if (entity.test(text)) throw new Error(`Bare ampersand in text: ${text.slice(0, 40)}`);
      parent.text += text;
    } else if (close) {
      if (parent.name !== close) throw new Error(`Expected </${parent.name}> but found </${close}>`);
      stack.pop();
    } else {
      const attributes: Record<string, string> = {};
      for (const [, name, value] of rawAttributes!.matchAll(/([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'[^']*')/g)) {
        if (Object.hasOwn(attributes, name!)) throw new Error(`Duplicate attribute ${name} on <${open}>`);
        if (entity.test(value ?? "")) throw new Error(`Bare ampersand in attribute ${name}`);
        attributes[name!] = value ?? "";
      }
      const node: XmlNode = { name: open!, attributes, children: [], text: "" };
      parent.children.push(node);
      if (!selfClosing) stack.push(node);
    }
  }
  if (stack.length !== 1 || root.children.length !== 1 || root.text.trim()) throw new Error("XML must have exactly one closed root element.");
  return root.children[0]!;
}

function all(node: XmlNode, name: string): XmlNode[] {
  return [...(node.name === name ? [node] : []), ...node.children.flatMap((child) => all(child, name))];
}

/** Unzips a package and parses every XML part, so a malformed part fails the test. */
function openPackage(bytes: Uint8Array) {
  const files = unzipSync(bytes);
  const xml = new Map<string, XmlNode>();
  for (const [name, body] of Object.entries(files)) {
    if (name.endsWith(".xml") || name.endsWith(".rels")) xml.set(name, parseXml(new TextDecoder().decode(body)));
  }
  const types = xml.get("[Content_Types].xml")!;
  const overrides = new Map(all(types, "Override").map((node) => [node.attributes.PartName!, node.attributes.ContentType!]));
  const defaults = new Map(all(types, "Default").map((node) => [node.attributes.Extension!, node.attributes.ContentType!]));
  return { files, xml, overrides, defaults, names: Object.keys(files) };
}

/** Every relationship target in the package resolves to a part that exists. */
function expectResolvableRelationships(pkg: ReturnType<typeof openPackage>) {
  for (const [name, node] of pkg.xml) {
    if (!name.endsWith(".rels")) continue;
    const base = name.replace(/(^|\/)_rels\/[^/]*\.rels$/, "$1");
    for (const rel of all(node, "Relationship")) {
      const parts = `${base}${rel.attributes.Target}`.split("/");
      const resolved: string[] = [];
      for (const part of parts) if (part === "..") resolved.pop(); else if (part && part !== ".") resolved.push(part);
      expect(pkg.names, `${name} -> ${rel.attributes.Target}`).toContain(resolved.join("/"));
    }
  }
}

const savedBytes = (objects: Map<string, Uint8Array>, sqlite: ReturnType<typeof fixture>["sqlite"]) => {
  const row = sqlite.prepare("SELECT name, mime, r2_key, size, scope, created_by FROM files WHERE r2_key GLOB 'generated-documents/*'").get() as Record<string, string | number>;
  return { row, bytes: objects.get(String(row.r2_key))! };
};

const chart = { type: "bar", title: "Revenue <Q>", categories: ["Q1", "Q2", "Q3"], series: [{ name: "2025", values: [10, 14, 9] }, { name: "2026", values: [12, -3, 21] }] } as const;

describe("generated spreadsheets", () => {
  it("saves a private workbook whose sheets hold typed cells, live formulas, formats and widths", async () => {
    const { env, sqlite, objects } = fixture();
    const result = await saveOfficeFile(env, "spreadsheet", {
      title: "Q1 budget",
      sheets: [
        {
          name: "Costs", header: ["Item", "Cost", "Qty", "Total", "Due", "Paid"],
          columns: [{ width: 30 }, { format: "currency", currency: "EUR" }, { format: "integer" }, { format: "currency" }, { format: "date" }],
          rows: [
            ["Paper & ink", 2.5, 10, { formula: "=B2*C2" }, { date: "2026-03-01" }, true],
            ["Total", null, { formula: "SUM(C2:C2)" }, { formula: "SUM(D2:D2)" }],
          ],
        },
        { name: "Notes", rows: [[{ formula: "Costs!D3" }]] },
      ],
    }, context);
    expect(result).toMatchObject({ ok: true, kind: "spreadsheet", title: "Q1 budget", sheets: 2, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", artifactId: expect.stringMatching(/^file_[a-f0-9]{24}$/) });
    expect(JSON.stringify(result)).not.toMatch(/generated-documents/);
    const { row, bytes } = savedBytes(objects, sqlite);
    expect(row).toMatchObject({ name: "Q1 budget.xlsx", scope: "personal", created_by: "alice", size: bytes.byteLength });
    expect(String(row.r2_key)).toMatch(/^generated-documents\/ws\/[0-9a-f-]+\.xlsx$/);

    const pkg = openPackage(bytes);
    expect(pkg.names[0]).toBe("[Content_Types].xml");
    expect(pkg.names).toEqual(expect.arrayContaining(["_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml", "docProps/core.xml"]));
    expect(pkg.overrides.get("/xl/workbook.xml")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml");
    expectResolvableRelationships(pkg);
    const workbook = pkg.xml.get("xl/workbook.xml")!;
    expect(all(workbook, "sheet").map((sheet) => sheet.attributes.name)).toEqual(["Costs", "Notes"]);
    expect(all(workbook, "calcPr")[0]!.attributes.fullCalcOnLoad).toBe("1");

    const sheet = pkg.xml.get("xl/worksheets/sheet1.xml")!;
    const cell = (reference: string) => all(sheet, "c").find((node) => node.attributes.r === reference)!;
    expect(all(cell("A1"), "t")[0]!.text).toBe("Item");
    expect(cell("A1").attributes.s).toBe("1");
    expect(all(cell("A2"), "t")[0]!.text).toBe("Paper &amp; ink");
    expect(all(cell("D2"), "f")[0]!.text).toBe("B2*C2");
    expect(all(cell("D2"), "v")).toEqual([]);
    expect(all(cell("C3"), "f")[0]!.text).toBe("SUM(C2:C2)");
    expect(all(cell("E2"), "v")[0]!.text).toBe(String(excelDateSerial("2026-03-01")));
    expect(cell("F2").attributes.t).toBe("b");
    expect(cell("B3")).toBeUndefined();
    expect(all(sheet, "pane")[0]!.attributes).toMatchObject({ ySplit: "1", state: "frozen" });
    expect(all(sheet, "col")[0]!.attributes).toMatchObject({ min: "1", width: "30" });
    const styles = pkg.xml.get("xl/styles.xml")!;
    const xfs = all(all(styles, "cellXfs")[0]!, "xf");
    const formatOf = (reference: string) => {
      const id = xfs[Number(cell(reference).attributes.s ?? 0)]!.attributes.numFmtId!;
      return all(styles, "numFmt").find((format) => format.attributes.numFmtId === id)?.attributes.formatCode ?? id;
    };
    expect(formatOf("B2")).toBe("&quot;€&quot;#,##0.00");
    expect(formatOf("D2")).toBe("&quot;$&quot;#,##0.00");
    expect(formatOf("E2")).toBe("14");
    expect(all(pkg.xml.get("xl/worksheets/sheet2.xml")!, "f")[0]!.text).toBe("Costs!D3");
  });

  it.each([
    [{ formula: "cmd|' /C calc'!A0" }, "link to other files"],
    [{ formula: "[Book2.xlsx]Sheet1!A1" }, "link to other files"],
    [{ formula: "WEBSERVICE(\"https://x.test\")" }, "fetch, link, or run"],
    [{ formula: "hyperlink(\"https://x.test\",\"x\")" }, "fetch, link, or run"],
    [{ date: "2026-02-30" }, "real calendar date"],
  ])("refuses an unsafe or invalid cell before storage: %j", async (cell, message) => {
    const { env, put } = fixture();
    const result = await saveOfficeFile(env, "spreadsheet", { title: "Sheet", sheets: [{ name: "One", rows: [[cell]] }] }, context);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining(message) });
    expect(put).not.toHaveBeenCalled();
  });

  it("refuses repeated sheet names", async () => {
    const { env, put } = fixture();
    const result = await saveOfficeFile(env, "spreadsheet", { title: "Sheet", sheets: [{ name: "Data", rows: [] }, { name: "data", rows: [] }] }, context);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("different name") });
    expect(put).not.toHaveBeenCalled();
  });

  it("needs a signed-in user and storage", async () => {
    const { env, put } = fixture();
    const input = { title: "Sheet", sheets: [{ name: "One", rows: [[1]] }] };
    expect(await saveOfficeFile(env, "spreadsheet", input, { runId: "r" })).toMatchObject({ ok: false, error: expect.stringContaining("signed-in user") });
    expect(await saveOfficeFile({ AGENT_AUDIT: env.AGENT_AUDIT } as Env, "spreadsheet", input, context)).toMatchObject({ ok: false });
    expect(put).not.toHaveBeenCalled();
  });
});

describe("generated presentations", () => {
  it("saves a 16:9 deck with title, bullet, table, image and native chart slides", async () => {
    const { env, sqlite, objects } = fixture();
    const imageId = await storeImage(env, objects);
    const result = await saveOfficeFile(env, "presentation", {
      title: "Launch plan",
      slides: [
        { kind: "title", title: "Spring launch", subtitle: "Plan & numbers" },
        { kind: "bullets", title: "Goals", bullets: ["Grow signups", { text: "Paid and organic", level: 1 }] },
        { kind: "table", title: "Budget", header: ["Item", "Cost"], rows: [["Ads", 1200]] },
        { kind: "image", title: "Logo", imageFileId: imageId, caption: "Our mark" },
        { kind: "chart", title: "Revenue", chart },
      ],
    }, context);
    expect(result).toMatchObject({ ok: true, kind: "presentation", slides: 5, mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
    const { row, bytes } = savedBytes(objects, sqlite);
    expect(row.name).toBe("Launch plan.pptx");

    const pkg = openPackage(bytes);
    expect(pkg.names).toEqual(expect.arrayContaining([
      "ppt/presentation.xml", "ppt/slideMasters/slideMaster1.xml", "ppt/slideLayouts/slideLayout1.xml", "ppt/theme/theme1.xml",
      "ppt/slides/slide1.xml", "ppt/slides/slide5.xml", "ppt/media/image1.png", "ppt/charts/chart1.xml", "ppt/embeddings/chart-data-1.xlsx",
    ]));
    expectResolvableRelationships(pkg);
    for (let index = 1; index <= 5; index += 1) expect(pkg.overrides.get(`/ppt/slides/slide${index}.xml`)).toBe("application/vnd.openxmlformats-officedocument.presentationml.slide+xml");
    expect(pkg.overrides.get("/ppt/charts/chart1.xml")).toBe("application/vnd.openxmlformats-officedocument.drawingml.chart+xml");
    expect(pkg.defaults.get("png")).toBe("image/png");
    expect(pkg.files["ppt/media/image1.png"]).toEqual(PNG);
    const presentation = pkg.xml.get("ppt/presentation.xml")!;
    expect(all(presentation, "p:sldId")).toHaveLength(5);
    expect(all(presentation, "p:sldSz")[0]!.attributes).toMatchObject({ cx: "12192000", cy: "6858000" });

    const text = (slide: number) => all(pkg.xml.get(`ppt/slides/slide${slide}.xml`)!, "a:t").map((node) => node.text);
    expect(text(1)).toEqual(["Spring launch", "Plan &amp; numbers"]);
    expect(text(2)).toEqual(expect.arrayContaining(["Goals", "Grow signups", "Paid and organic", "2 / 5"]));
    expect(all(pkg.xml.get("ppt/slides/slide3.xml")!, "a:tc")).toHaveLength(4);
    expect(all(pkg.xml.get("ppt/slides/slide4.xml")!, "p:pic")).toHaveLength(1);

    const chartPart = pkg.xml.get("ppt/charts/chart1.xml")!;
    expect(all(chartPart, "c:barChart")).toHaveLength(1);
    expect(all(chartPart, "c:ser")).toHaveLength(2);
    expect(all(chartPart, "c:f").map((node) => node.text)).toContain("Sheet1!$C$2:$C$4");
    expect(all(all(chartPart, "c:numCache")[1]!, "c:v").map((node) => node.text)).toEqual(["12", "-3", "21"]);
    expect(all(chartPart, "c:externalData")).toHaveLength(1);
    const data = openPackage(pkg.files["ppt/embeddings/chart-data-1.xlsx"]!);
    expect(all(data.xml.get("xl/worksheets/sheet1.xml")!, "c")).toHaveLength(12);
  });

  it("refuses an image the caller cannot read and stores nothing", async () => {
    const { env, objects, put } = fixture();
    const imageId = await storeImage(env, objects, "bob");
    const result = await saveOfficeFile(env, "presentation", { title: "Deck", slides: [{ kind: "image", imageFileId: imageId }] }, context);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("not a PNG or JPEG file you can use") });
    expect(put).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...chart, series: [{ name: "Short", values: [1, 2] }] }, "one value per category"],
    [{ type: "pie", categories: ["A", "B"], series: [{ name: "One", values: [1, 2] }, { name: "Two", values: [3, 4] }] }, "exactly one series"],
    [{ type: "pie", categories: ["A", "B"], series: [{ name: "One", values: [-1, 2] }] }, "zero or more"],
  ])("refuses an inconsistent chart before storage: %j", async (spec, message) => {
    const { env, put } = fixture();
    const result = await saveOfficeFile(env, "presentation", { title: "Deck", slides: [{ kind: "chart", chart: spec }] }, context);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining(message) });
    expect(put).not.toHaveBeenCalled();
  });
});

describe("generated Word documents", () => {
  it("saves headings, paragraphs, restarting numbered lists, a table, a chart and an image", async () => {
    const { env, sqlite, objects } = fixture();
    const imageId = await storeImage(env, objects);
    const result = await saveOfficeFile(env, "document", {
      title: "Field report",
      blocks: [
        { kind: "heading", level: 1, text: "Summary" },
        { kind: "paragraph", text: "Line one\nline <two>" },
        { kind: "paragraph", runs: [{ text: "Bold", bold: true }, { text: " italic", italic: true }] },
        { kind: "list", items: ["a", { text: "b", level: 1 }] },
        { kind: "list", ordered: true, items: ["first", "second"] },
        { kind: "list", ordered: true, items: ["restart"] },
        { kind: "table", header: ["Name", "Score"], rows: [["Ada", 9]] },
        { kind: "chart", chart: { type: "line", categories: ["Jan", "Feb"], series: [{ name: "Users", values: [3, 7] }] } },
        { kind: "pageBreak" },
        { kind: "image", imageFileId: imageId, caption: "Mark" },
      ],
    }, context);
    expect(result).toMatchObject({ ok: true, kind: "document", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    const { row, bytes } = savedBytes(objects, sqlite);
    expect(row.name).toBe("Field report.docx");

    const pkg = openPackage(bytes);
    expect(pkg.names).toEqual(expect.arrayContaining(["word/document.xml", "word/styles.xml", "word/numbering.xml", "word/charts/chart1.xml", "word/embeddings/chart-data-1.xlsx", "word/media/image2.png"]));
    expect(pkg.overrides.get("/word/document.xml")).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml");
    expectResolvableRelationships(pkg);
    const document = pkg.xml.get("word/document.xml")!;
    const styles = all(document, "w:pStyle").map((node) => node.attributes["w:val"]);
    expect(styles.slice(0, 2)).toEqual(["Title", "Heading1"]);
    expect(all(document, "w:t").map((node) => node.text)).toEqual(expect.arrayContaining(["Field report", "Line one", "line &lt;two&gt;", "Bold", " italic"]));
    expect(all(document, "w:numId").map((node) => node.attributes["w:val"])).toEqual(["1", "1", "2", "2", "3"]);
    expect(all(document, "w:tbl")).toHaveLength(1);
    expect(all(document, "c:chart")).toHaveLength(1);
    expect(all(document, "a:blip")).toHaveLength(1);
    const numbering = pkg.xml.get("word/numbering.xml")!;
    expect(all(numbering, "w:num").map((node) => node.attributes["w:numId"])).toEqual(["1", "2", "3"]);
    expect(all(pkg.xml.get("word/charts/chart1.xml")!, "c:lineChart")).toHaveLength(1);
  });
});

describe("generated charts", () => {
  it("saves a static SVG with escaped labels and no active content", async () => {
    const { env, sqlite, objects } = fixture();
    const result = await saveOfficeFile(env, "chart", { title: "Revenue chart", chart }, context);
    expect(result).toMatchObject({ ok: true, kind: "chart", mime: "image/svg+xml" });
    const { row, bytes } = savedBytes(objects, sqlite);
    expect(row).toMatchObject({ name: "Revenue chart.svg", mime: "image/svg+xml" });
    const svg = new TextDecoder().decode(bytes);
    const root = parseXml(svg);
    expect(root.name).toBe("svg");
    expect(all(root, "rect").filter((node) => node.children.some((child) => child.name === "title"))).toHaveLength(6);
    expect(all(root, "text").map((node) => node.text)).toContain("Revenue &lt;Q&gt;");
    expect(svg).not.toMatch(/<script|\son[a-z]+=|href|url\(/i);
  });

  it("draws a pie as slices with shares in the legend", async () => {
    const { env, objects, sqlite } = fixture();
    await saveOfficeFile(env, "chart", { title: "Mix", chart: { type: "pie", categories: ["A", "B"], series: [{ name: "Share", values: [3, 1] }] } }, context);
    const root = parseXml(new TextDecoder().decode(savedBytes(objects, sqlite).bytes));
    expect(all(root, "path")).toHaveLength(2);
    expect(all(root, "text").map((node) => node.text)).toEqual(["A · 75%", "B · 25%"]);
  });
});

describe("office helpers", () => {
  it("computes Excel date serials, nice ticks, image sizes and capped image fits", () => {
    expect(excelDateSerial("1900-03-01")).toBe(61);
    expect(excelDateSerial("2026-01-01")).toBe(46023);
    expect(chartTicks([12, -3, 21])).toEqual([-5, 0, 5, 10, 15, 20, 25]);
    expect(formulaProblem("SUM(A1:A3)")).toBeNull();
    expect(imageSize(PNG)).toEqual({ type: "png", width: 2, height: 1 });
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 30, 0, 40, 3, 0, 0, 0, 0, 0, 0, 0, 0]))).toEqual({ type: "jpeg", width: 40, height: 30 });
    expect(imageSize(new TextEncoder().encode("<svg/>"))).toBeNull();
    expect(fitImage({ width: 2, height: 1 }, { x: 0, y: 0, cx: 9_144_000, cy: 9_144_000 })).toEqual({ x: 4_552_950, y: 4_562_475, cx: 38_100, cy: 19_050 });
  });
});
