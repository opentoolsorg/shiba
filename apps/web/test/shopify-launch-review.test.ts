import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MAX_CSV_BYTES, reviewLaunchCsv, SAMPLE_CSV } from '../src/lib/shopify-launch-review.ts';

const header = 'Handle,Title,Variant SKU,Variant Price,Image Src\n';
test('sample finds real seeded issues and does not flag valid variants', () => {
  const review = reviewLaunchCsv(SAMPLE_CSV);
  assert.equal(review.rows, 5);
  assert.equal(review.products, 4);
  assert.deepEqual(review.findings.map((f) => f.check), [
    'No valid product image URL in this handle group',
    'Repeated SKU (also row 4)', 'Missing or invalid variant price',
    'Variant SKU needs confirmation',
  ]);
});
test('quoted fields, CRLF and image-only continuation are supported', () => {
  const report = reviewLaunchCsv(header.replace('\n', '\r\n') + 'a,"Title, with ""quote""\nnext line",A,12.50,\r\na,,,,https://example.com/a.png');
  assert.equal(report.products, 1);
  assert.deepEqual(report.findings, []);
});
test('invalid shape, malformed CSV and excessive data stop safely', () => {
  assert.throws(() => reviewLaunchCsv('Handle,Title\na,A'), /Missing column/);
  assert.throws(() => reviewLaunchCsv(header + 'a,"bad'), /Unclosed/);
  assert.throws(() => reviewLaunchCsv(header + 'a,A,SKU,12'), /column count/);
  assert.throws(() => reviewLaunchCsv('a'.repeat(MAX_CSV_BYTES + 1)), /1 MB/);
});
test('a pack grants no tools, and its routine is disabled', () => {
  const pack = JSON.parse(readFileSync(new URL('../public/employee-packs/shopify-launch-reviewer.json', import.meta.url), 'utf8'));
  assert.equal(pack.format, 'shiba.employee-bundle.v2');
  assert.equal(pack.audience, 'personal');
  assert.deepEqual(pack.toolGrants, []);
  assert.deepEqual(pack.requirements, []);
  assert.ok(pack.routines.every((routine: { enabled: boolean }) => !routine.enabled));
});

test('blank records do not shift the reported CSV row', () => {
  const result = reviewLaunchCsv(header + '\na,Title,SKU,12.00,https://example.com/a.png\nb,Next,SKU,bad,https://example.com/b.png');
  assert.equal(result.rows, 2);
  assert.deepEqual(result.findings.map((f) => [f.row, f.check]), [[4, 'Repeated SKU (also row 3)'], [4, 'Missing or invalid variant price']]);
});

test('image continuation does not hide incomplete variants or unrecognized data', () => {
  const report = reviewLaunchCsv('Handle,Title,Variant SKU,Variant Price,Image Src,Option1 Name,Option1 Value,Option2 Value,Variant Barcode,Image Position,Image Alt Text,Custom field\n'
    + 'a,Shirt,A,12.00,https://example.com/a.png,Size,S,,,,,\n'
    + 'a,,,,https://example.com/b.png,Size,M,,,,,\n'
    + 'a,,,,https://example.com/c.png,,,Red,,,,\n'
    + 'a,,,,https://example.com/d.png,,,,123456,,,\n'
    + 'a,,,,https://example.com/e.png,,,,,2,Back view,\n'
    + 'a,,,,https://example.com/f.png,,,,,,,Unknown');
  const expected = ['Variant SKU needs confirmation', 'Missing or invalid variant price'];
  assert.deepEqual(report.findings.map((f) => [f.row, f.check]), [3,4,5,7].flatMap((row) => expected.map((check) => [row, check])));
});


test('current Shopify export headers and legacy headers produce identical findings', () => {
  const current = 'URL handle,Title,SKU,Price,Product image URL,Image position,Image alt text,Option1 name,Option1 value,Variant image URL\n'
    + 'a,Shirt,A,12.00,https://example.com/a.png,1,Front,Size,S,\n'
    + 'a,,,,https://example.com/b.png,2,Back,,,\n'
    + 'a,,,,https://example.com/c.png,3,Side,Size,M,\n'
    + 'a,,,,https://example.com/d.png,4,Detail,,,https://example.com/variant.png';
  const legacy = current.replace('URL handle,Title,SKU,Price,Product image URL,Image position,Image alt text,Option1 name,Option1 value,Variant image URL', 'Handle,Title,Variant SKU,Variant Price,Image Src,Image Position,Image Alt Text,Option1 Name,Option1 Value,Variant Image');
  const report = reviewLaunchCsv(current);
  assert.deepEqual(report, reviewLaunchCsv(legacy));
  assert.equal(report.products, 1);
  assert.equal(report.rows, 4);
  assert.deepEqual(report.findings.map((f) => [f.row, f.check]), [
    [4, 'Variant SKU needs confirmation'], [4, 'Missing or invalid variant price'],
    [5, 'Variant SKU needs confirmation'], [5, 'Missing or invalid variant price'],
  ]);
});

test('reject duplicate current and legacy aliases before selecting column values', () => {
  const currentHeader = 'URL handle,Title,SKU,Price,Product image URL,Image position,Image alt text';
  for (const alias of ['Handle', 'Variant SKU', 'Variant Price', 'Image Src', 'Image Position', 'Image Alt Text', 'SKU']) {
    assert.throws(() => reviewLaunchCsv(currentHeader + ',' + alias + '\na,Shirt,A,12,https://example.com/a.png,1,Front,conflict'), /Duplicate CSV headers/);
  }
});

test('mixed supported header names, whitespace and BOM are understood', () => {
  const report = reviewLaunchCsv('\uFEFF URL handle , Title ,Variant SKU,Price,Image Src\na,Shirt,A,12,https://example.com/a.png');
  assert.deepEqual(report.findings, []);
});
