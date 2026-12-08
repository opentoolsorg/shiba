/** Safe extraction for the gzip-compressed `git archive` source release. */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { gunzipSync } from "node:zlib";

const BLOCK = 512;

function zero(block: Buffer) {
  for (const byte of block) if (byte !== 0) return false;
  return true;
}

function text(block: Buffer, start: number, length: number) {
  const end = block.indexOf(0, start);
  return block.toString("utf8", start, end === -1 || end > start + length ? start + length : end);
}

function octal(block: Buffer, start: number, length: number) {
  const raw = text(block, start, length).trim();
  if (!/^[0-7]*$/.test(raw)) throw new Error("invalid tar numeric field");
  return raw ? Number.parseInt(raw, 8) : 0;
}

function parsePax(body: Buffer) {
  const out = new Map<string, string>();
  let at = 0;
  while (at < body.length) {
    const space = body.indexOf(0x20, at);
    if (space === -1) break;
    const len = Number.parseInt(body.toString("utf8", at, space), 10);
    if (!Number.isSafeInteger(len) || len <= 0 || at + len > body.length) {
      throw new Error("invalid tar pax record");
    }
    const record = body.toString("utf8", space + 1, at + len - 1);
    const eq = record.indexOf("=");
    if (eq > 0) out.set(record.slice(0, eq), record.slice(eq + 1));
    at += len;
  }
  return out;
}

function cleanEntryName(name: string, stripComponents: number) {
  if (!name || name.includes("\0")) return null;
  const posix = name.replaceAll("\\", "/");
  if (posix.startsWith("/") || /^[A-Za-z]:\//.test(posix)) {
    throw new Error(`unsafe absolute archive path ${JSON.stringify(name)}`);
  }
  const parts = posix.split("/").filter((part) => part && part !== ".");
  if (parts.includes("..")) throw new Error(`unsafe archive path ${JSON.stringify(name)}`);
  const stripped = parts.slice(stripComponents).join("/");
  return stripped || null;
}

function destinationWithin(dest: string, entry: string) {
  const target = resolve(dest, entry);
  const root = resolve(dest);
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new Error(`archive entry escapes destination: ${entry}`);
  }
  return target;
}

/**
 * Extract a tar.gz buffer while rejecting links, device nodes, absolute paths,
 * traversal, and gzip expansion beyond `maxBytes`. PAX path overrides and GNU
 * long names are supported because git archive can emit either for long paths.
 */
export function extractTarGz(
  archive: Buffer,
  dest: string,
  options: { stripComponents?: number; maxBytes?: number; maxFiles?: number } = {},
) {
  const stripComponents = options.stripComponents ?? 1;
  const maxBytes = options.maxBytes ?? 1024 * 1024 * 1024;
  const maxFiles = options.maxFiles ?? 20000;
  let data: Buffer;
  try {
    data = gunzipSync(archive, { maxOutputLength: maxBytes });
  } catch (error) {
    throw new Error(
      `source archive is not valid gzip within the size limit: ${(error as Error).message}`,
    );
  }
  mkdirSync(dest, { recursive: true });
  let offset = 0;
  let files = 0;
  let bytes = 0;
  let paxPath: string | null | undefined = null;
  let gnuLongName = null;
  const entries = [];

  while (offset + BLOCK <= data.length) {
    const header = data.subarray(offset, offset + BLOCK);
    offset += BLOCK;
    if (zero(header)) break;
    if (header.toString("utf8", 257, 262) !== "ustar") {
      throw new Error("unsupported tar archive (missing ustar header)");
    }
    const storedChecksum = octal(header, 148, 8);
    let checksum = 0;
    for (let index = 0; index < BLOCK; index += 1)
      checksum += index >= 148 && index < 156 ? 0x20 : header[index]!;
    if (checksum !== storedChecksum) throw new Error("invalid tar header checksum");
    const size = octal(header, 124, 12);
    if (!Number.isSafeInteger(size) || size < 0 || bytes + size > maxBytes) {
      throw new Error("archive exceeds the uncompressed size limit");
    }
    const padded = Math.ceil(size / BLOCK) * BLOCK;
    if (offset + padded > data.length) throw new Error("truncated tar archive");
    const body = data.subarray(offset, offset + size);
    offset += padded;
    const type = String.fromCharCode(header[156]!);

    if (type === "x") {
      const pax = parsePax(body);
      if (pax.has("path")) paxPath = pax.get("path");
      continue;
    }
    if (type === "g") continue;
    if (type === "L") {
      gnuLongName = body.toString("utf8").replace(/\0+$/, "");
      continue;
    }
    if (type === "K") throw new Error("hard links are not supported in source archives");

    const prefix = text(header, 345, 155);
    const baseName = text(header, 0, 100);
    const rawName = paxPath ?? gnuLongName ?? (prefix ? `${prefix}/${baseName}` : baseName);
    paxPath = null;
    gnuLongName = null;
    const name = cleanEntryName(rawName, stripComponents);
    if (!name) continue;
    const target = destinationWithin(dest, normalize(name));

    if (type === "5") {
      mkdirSync(target, { recursive: true });
      entries.push({ type: "directory", path: name });
      continue;
    }
    if (type !== "0" && type !== "\0" && type !== "7") {
      throw new Error(`unsupported archive entry type ${JSON.stringify(type)} for ${name}`);
    }
    files += 1;
    if (files > maxFiles) throw new Error("archive exceeds the file count limit");
    bytes += size;
    mkdirSync(dirname(target), { recursive: true });
    const mode = octal(header, 100, 8) & 0o777;
    writeFileSync(target, body, { mode: mode || 0o644 });
    entries.push({ type: "file", path: name, size });
  }
  return entries;
}

type TarEntry = {
  name: string;
  body?: string | Buffer;
  type?: "dir";
  tarType?: string;
  mode?: number;
};

/** Build a small ustar archive in memory for tests and fixture verification. */
export function buildTar(entries: readonly TarEntry[]) {
  const chunks = [];
  const addHeader = (name: string, size: number, type: string, mode = 0o644) => {
    if (Buffer.byteLength(name) > 100) throw new Error("test tar helper only supports short names");
    const header = Buffer.alloc(BLOCK);
    header.write(name, 0, "utf8");
    header.write(mode.toString(8).padStart(7, "0"), 100, "utf8");
    header.write("0000000\0", 108, "utf8");
    header.write("0000000\0", 116, "utf8");
    header.write(size.toString(8).padStart(11, "0"), 124, "utf8");
    header.write("00000000000", 136, "utf8");
    header.write("        ", 148, "utf8");
    header.write(type, 156, "utf8");
    header.write("ustar\0", 257, "utf8");
    header.write("00", 263, "utf8");
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(sum.toString(8).padStart(6, "0"), 148, "utf8");
    header.write("\0 ", 154, "utf8");
    chunks.push(header);
  };
  for (const entry of entries) {
    const body = Buffer.from(entry.body ?? "");
    addHeader(
      entry.name,
      entry.type === "dir" ? 0 : body.length,
      entry.type === "dir" ? "5" : (entry.tarType ?? "0"),
      entry.mode,
    );
    if (entry.type !== "dir") {
      chunks.push(body);
      const rest = BLOCK - (body.length % BLOCK);
      if (rest < BLOCK) chunks.push(Buffer.alloc(rest));
    }
  }
  chunks.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(chunks);
}
