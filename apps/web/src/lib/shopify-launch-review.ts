/** Local, deterministic preview for a narrow Shopify product-export checklist.
 * No network, storage or store writes. This is not a full Shopify import validator. */
export const MAX_CSV_BYTES = 1_000_000;
const MAX_ROWS = 5_000;
const IMAGE_ONLY_HEADERS = new Set(['Handle', 'Image Src', 'Image Position', 'Image Alt Text']);
const REQUIRED_HEADERS = ['Handle', 'Title', 'Variant SKU', 'Variant Price', 'Image Src'] as const;
// Shopify keeps older export names for compatibility. Normalize only checklist and
// product-image metadata fields; every other nonempty field remains variant evidence.
// https://help.shopify.com/en/manual/products/import-export/using-csv
const HEADER_ALIASES = new Map([
  ['handle', 'Handle'], ['url handle', 'Handle'],
  ['title', 'Title'],
  ['variant sku', 'Variant SKU'], ['sku', 'Variant SKU'],
  ['variant price', 'Variant Price'], ['price', 'Variant Price'],
  ['image src', 'Image Src'], ['product image url', 'Image Src'],
  ['image position', 'Image Position'], ['image alt text', 'Image Alt Text'],
]);
const CURRENT_HEADER_NAMES = new Map<string, string>([
  ['Handle', 'URL handle'], ['Variant SKU', 'SKU'],
  ['Variant Price', 'Price'], ['Image Src', 'Product image URL'],
]);

export const SAMPLE_CSV = `URL handle,Title,SKU,Price,Product image URL
linen-shirt,Linen shirt,LINEN-S,49.00,https://example.com/linen.jpg
linen-shirt,,LINEN-M,49.00,
canvas-bag,Canvas bag,BAG-01,29.00,
gift-set,Gift set,BAG-01,not-set,https://example.com/gift.jpg
summer-hat,Summer hat,,19.00,https://example.com/hat.jpg`;

type Finding = { row: number; handle: string; severity: 'Review' | 'Blocker'; check: string };
export type LaunchReview = { rows: number; products: number; findings: Finding[] };

/** Parse quoted CSV cells (including commas, escaped quotes and embedded newlines).
 * Reject malformed input instead of guessing its columns. */
function parseCsv(csv: string): string[][] {
  if (new TextEncoder().encode(csv).length > MAX_CSV_BYTES) throw new Error('Use a CSV smaller than 1 MB.');
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, closed = false;
  const pushCell = () => { row.push(cell); cell = ''; closed = false; };
  const pushRow = () => {
    pushCell();
    rows.push(row);
    if (rows.length > MAX_ROWS + 1) throw new Error('Use at most 5,000 data rows.');
    row = [];
  };
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i]!;
    if (quoted) {
      if (char === '"') {
        if (csv[i + 1] === '"') { cell += '"'; i++; }
        else { quoted = false; closed = true; }
      } else cell += char;
    } else if (char === ',') pushCell();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && csv[i + 1] === '\n') i++;
      pushRow();
    } else if (char === '"' && !cell && !closed) quoted = true;
    else {
      if (closed || char === '"') throw new Error('Malformed quoted CSV field.');
      cell += char;
    }
  }
  if (quoted) throw new Error('Unclosed quoted CSV field.');
  if (row.length || cell || closed) pushRow();
  return rows;
}

export function reviewLaunchCsv(csv: string): LaunchReview {
  const [headers, ...records] = parseCsv(csv.replace(/^\uFEFF/, ''));
  const rows = records.map((values, index) => ({values, number: index + 2})).filter(({values}) => values.some((value) => value.trim()));
  if (!headers || rows.length === 0) throw new Error('Include the header and at least one product row.');
  const columns = headers.map((name) => HEADER_ALIASES.get(name.trim().toLowerCase()) ?? name.trim());
  if (new Set(columns).size !== columns.length) throw new Error('Duplicate CSV headers (including equivalent current and legacy names).');
  for (const header of REQUIRED_HEADERS) {
    if (!columns.includes(header)) {
      const current = CURRENT_HEADER_NAMES.get(header);
      throw new Error('Missing column: ' + (current ? current + ' (legacy: ' + header + ')' : header));
    }
  }
  if (rows.some(({values}) => values.length !== columns.length)) throw new Error('Each data row must match the header column count.');

  const findings: Finding[] = [];
  const groups = new Map<string, { row: number; title: boolean; image: boolean }>();
  const skus = new Map<string, number>();
  for (const { values: row, number } of rows) {
    const value = (name: typeof REQUIRED_HEADERS[number]) => (row[columns.indexOf(name)] ?? '').trim();
    const handle = value('Handle'), title = value('Title'), sku = value('Variant SKU'), price = value('Variant Price'), image = value('Image Src');
    const flag = (severity: Finding['severity'], check: string) => findings.push({ row: number, handle: handle || '(missing)', severity, check });
    if (!handle) { flag('Blocker', 'Missing product handle'); continue; }
    const old = groups.get(handle);
    const group = old ?? { row: number, title: false, image: false };
    group.title ||= Boolean(title);
    if (image) {
      try {
        const url = new URL(image);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error();
        group.image = true;
      } catch { flag('Review', 'Image URL is not a plain HTTP(S) address'); }
    }
    groups.set(handle, group);
    // Only skip an image continuation when all populated columns are known image metadata.
    // Option values, variant fields and unrecognized data may identify a separate variant.
    if (old && image && row.every((cell, index) => !cell.trim() || IMAGE_ONLY_HEADERS.has(columns[index]!))) continue;
    if (!sku) flag('Review', 'Variant SKU needs confirmation');
    else {
      const key = sku.toLowerCase();
      const earlier = skus.get(key);
      if (earlier !== undefined) flag('Review', 'Repeated SKU (also row ' + earlier + ')');
      else skus.set(key, number);
    }
    if (!/^\d+(?:\.\d{1,2})?$/.test(price)) flag('Blocker', 'Missing or invalid variant price');
    else if (Number(price) === 0) flag('Review', 'Zero price needs confirmation');
  }
  for (const [handle, group] of groups) {
    if (!group.title) findings.push({ row: group.row, handle, severity: 'Blocker', check: 'No product title in this handle group' });
    if (!group.image) findings.push({ row: group.row, handle, severity: 'Review', check: 'No valid product image URL in this handle group' });
  }
  return { rows: rows.length, products: groups.size, findings: findings.sort((a, b) => a.row - b.row) };
}
