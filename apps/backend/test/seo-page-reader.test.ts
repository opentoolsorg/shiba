import { describe, expect, it, vi } from "vitest";
import { pageFacts, readPage } from "../src/jobs/seo/page-reader.js";
import { publicPageUrl } from "../src/jobs/seo/public-page-url.js";

const words = Array.from({ length: 60 }, (_, index) => `word${index}`).join(" ");
const html = `<!doctype html><html><head>
<title> Clean a wool&nbsp;coat </title><meta name="Description" content="How to do it."><link rel="canonical" href="/coat">
<script type="application/ld+json">{"@graph":[{"@type":"Article","author":{"@type":"Person"}}]}</script>
</head><body><nav>Home Shop</nav><header><h1>Clean a coat</h1></header>
<main><h2>What you <em>need</em></h2><p>A <b>soft</b> brush.</p><p>${words}</p><p hidden>Secret</p><script>track()</script>
<img src="a.png"><img src="b.png" alt=""></main><footer><h2>About</h2></footer></body></html>`;
const page = (body: string, init: ResponseInit = {}) =>
  new Response(body, { ...init, headers: { "Content-Type": "text/html; charset=utf-8", ...init.headers } });

describe("SEO page reader", () => {
  it("reads what a search engine sees and leaves out menus, scripts and hidden text", () => {
    const facts = pageFacts(html, "https://shop.test/coat?ref=1");
    expect(facts).toMatchObject({
      title: "Clean a wool coat", description: "How to do it.", canonical: "https://shop.test/coat", noindex: false,
      headings: [{ level: 1, text: "Clean a coat" }, { level: 2, text: "What you need" }],
      images: 2, imagesWithoutAlt: 1, dataTypes: ["Article", "Person"],
    });
    expect(facts.text).toBe(`What you need\nA soft brush.\n${words}`);
    expect(facts.words).toBe(66);
  });

  it("reads a page that nests deeper than the call stack", () => {
    const deep = pageFacts(`${"<div>".repeat(30_000)}end`, "https://shop.test/");
    expect(deep.text).toBe("end");
  });

  it("stops at HTML that grows without end, and reads many open headings in a short time", () => {
    const grows = `<p>${Array.from({ length: 1_000 }, (_, index) => `<b a=${index}>`).join("")}${"<p>x".repeat(1_000)}`;
    expect(() => pageFacts(grows, "https://shop.test/")).toThrow("too complex");
    const facts = pageFacts(`${"<h1><div>".repeat(5_000)}end`, "https://shop.test/");
    expect(facts.headings).toHaveLength(60);
    expect(pageFacts(`<h1>${"long ".repeat(9_000)}`, "https://shop.test/").headings[0]!.text).toHaveLength(500);
  });

  it.each([
    ['<meta name="robots" content="index,follow"><meta name="robots" content="NOINDEX, follow">', "", true],
    ['<meta name="googlebot" content="none">', "", true],
    ['<meta name="robots" content="max-image-preview:none, max-snippet:-1">', "", false],
    ["", "otherbot: noindex, nofollow", false],
    ["", "otherbot: nofollow, googlebot: noindex", true],
    ["", "max-image-preview:none, noindex", true],
  ])("reads robots rules: %s %s", async (meta, header, hidden) => {
    const fetchImpl = async () => page(`<head>${meta}</head>`, { headers: header ? { "X-Robots-Tag": header } : {} });
    expect((await readPage("https://shop.test/", fetchImpl as unknown as typeof fetch)).noindex).toBe(hidden);
  });

  it("reads a page inside one form, a page with several articles, and structured data in tags", () => {
    const facts = pageFacts(`<form><h1><img alt="Wool coats"></h1><p>${words}</p><button>Buy</button></form><div hidden><h1>Old</h1></div>`, "https://shop.test/");
    expect(facts).toMatchObject({ words: 60, headings: [{ level: 1, text: "Wool coats" }] });
    const list = pageFacts(`<article itemscope itemtype="https://schema.org/Product">${words}</article><article>${words} last</article>`, "https://shop.test/");
    expect(list).toMatchObject({ words: 121, dataTypes: ["Product"] });
  });

  it("skips a main part that is hidden", () => {
    const facts = pageFacts(`<div hidden><main>${words}</main></div><main><p>${words} shown</p></main>`, "https://shop.test/");
    expect(facts.text).toBe(`${words} shown`);
  });

  it("counts words in a language with vowel signs and in one with no spaces", () => {
    expect(pageFacts("<p>ऊनी कोट कैसे साफ करें</p>", "https://shop.test/").words).toBe(5);
    expect(pageFacts("<p>ウールのコートを家で洗う方法</p>", "https://shop.test/").words).toBeGreaterThan(5);
  });

  it("uses the character set that the page names", async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode('<meta charset="windows-1252"><title>Caf'), 0xe9, ...new TextEncoder().encode("</title>")]);
    const fetchImpl = async () => new Response(bytes, { headers: { "Content-Type": "text/html" } });
    expect((await readPage("https://shop.test/", fetchImpl as unknown as typeof fetch)).title).toBe("Café");
  });

  it.each([
    "http://localhost/", "https://127.0.0.1/", "https://10.0.0.1/", "https://192.168.1.1/", "https://169.254.169.254/latest", "https://2130706433/",
    "https://[::1]/", "https://[fd00::1]/", "https://db.internal/", "https://printer.lan/", "https://intranet/", "https://shop.test:8443/",
    "https://user:pass@shop.test/", "ftp://shop.test/", "file:///etc/passwd", "javascript:alert(1)", "not a page",
  ])("refuses an address that is not a public page: %s", (address) => {
    expect(() => publicPageUrl(address)).toThrow("not the address of a public web page");
  });

  it("adds https and drops the fragment", () => {
    expect(publicPageUrl(" shop.test/coat#top ").href).toBe("https://shop.test/coat");
    expect(publicPageUrl("shop.test:443/coat").href).toBe("https://shop.test/coat");
    expect(publicPageUrl("http://shop.test/coat").href).toBe("https://shop.test/coat");
  });

  it("follows a redirect and checks each new address", async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      url === "https://shop.test/old" ? page("", { status: 301, headers: { Location: "/new" } })
        : url === "https://shop.test/new" ? page(html, { headers: { "X-Robots-Tag": "noindex" } })
          : page("", { status: 302, headers: { Location: "https://169.254.169.254/latest" } }));
    expect(await readPage("shop.test/old", fetchImpl as unknown as typeof fetch)).toMatchObject({ url: "https://shop.test/new", noindex: true, cut: false });
    await expect(readPage("https://trap.test/", fetchImpl as unknown as typeof fetch)).rejects.toThrow("not the address of a public web page");
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(["https://shop.test/old", "https://shop.test/new", "https://trap.test/"]);
  });

  it("reads only the first part of a very large page", async () => {
    const large = async () => page(`<title>Big</title><main><p>start ${"<p>filler text</p>".repeat(50_000)}<p>end-of-page`);
    const facts = await readPage("https://shop.test/", large as unknown as typeof fetch);
    expect(facts).toMatchObject({ title: "Big", cut: true });
    expect(facts.text).not.toContain("end-of-page");
  });

  it.each([
    [404, "text/html", "There is no page at this address."],
    [403, "text/html", "did not let Shiba read this page"],
    [500, "text/html", "answered with an error (500)"],
    [200, "application/pdf", "not a web page"],
  ])("says why it cannot read a page: %d %s", async (status, type, reason) => {
    const fetchImpl = async () => page("x", { status, headers: { "Content-Type": type } });
    await expect(readPage("https://shop.test/", fetchImpl as unknown as typeof fetch)).rejects.toThrow(reason);
  });

  it("stops after too many redirects and explains a failed connection", async () => {
    const loop = vi.fn(async () => page("", { status: 302, headers: { Location: "/again" } }));
    await expect(readPage("https://shop.test/", loop as unknown as typeof fetch)).rejects.toThrow("too many times");
    expect(loop).toHaveBeenCalledTimes(5);
    const down = async () => { throw new TypeError("connect failed to 1.2.3.4"); };
    await expect(readPage("https://shop.test/", down as unknown as typeof fetch)).rejects.toThrow("Shiba could not open this page. Check the address.");
  });
});
