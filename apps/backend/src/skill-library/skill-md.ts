import { SKILL_MARKETPLACE_LIMITS } from "@shiba/shared";

/**
 * SKILL.md parsing for marketplace bundles. The document is untrusted text:
 * only `name` and `description` are read from its frontmatter, and the body is
 * stored as reviewable instructions. Nothing in it is fetched or executed.
 */
export class SkillMarkdownError extends Error {}

export interface ParsedSkillMarkdown {
  name: string;
  description: string;
  instructions: string;
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** True when `text` holds no NUL or other control characters besides tab and newlines. */
export function isPlainText(text: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
  return !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text);
}

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function skillSlug(value: string): string | null {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64).replace(/-+$/, "");
  return SLUG.test(slug) ? slug : null;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && (trimmed.startsWith("\"") && trimmed.endsWith("\"") || trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseSkillMarkdown(raw: string): ParsedSkillMarkdown {
  if (raw.length > SKILL_MARKETPLACE_LIMITS.maxSkillMarkdownChars) throw new SkillMarkdownError("skill_too_large");
  if (!isPlainText(raw)) throw new SkillMarkdownError("skill_not_text");
  const text = normalizeNewlines(raw).replace(/^﻿/, "");
  const fields = new Map<string, string>();
  let body = text;
  if (text.startsWith("---\n")) {
    const end = text.indexOf("\n---", 3);
    if (end < 0) throw new SkillMarkdownError("skill_frontmatter_unclosed");
    const afterFence = text.indexOf("\n", end + 4);
    for (const line of text.slice(4, end).split("\n")) {
      const match = line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/);
      if (match) fields.set(match[1]!.toLowerCase(), unquote(match[2]!));
    }
    body = afterFence < 0 ? "" : text.slice(afterFence + 1);
  }
  const instructions = body.trim();
  if (!instructions) throw new SkillMarkdownError("skill_instructions_missing");
  if (instructions.length > SKILL_MARKETPLACE_LIMITS.maxInstructionChars) throw new SkillMarkdownError("skill_instructions_too_large");
  const heading = instructions.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const name = (fields.get("name") || heading || "").trim();
  if (!name || name.length > 100) throw new SkillMarkdownError("skill_name_invalid");
  const description = (fields.get("description") ?? "").trim();
  if (description.length > 500) throw new SkillMarkdownError("skill_description_too_long");
  return { name, description, instructions };
}

/** Render a SKILL.md document from stored fields; the inverse of {@link parseSkillMarkdown}. */
export function renderSkillMarkdown(skill: { name: string; description?: string; instructions: string }): string {
  const lines = ["---", `name: ${oneLine(skill.name)}`];
  if (skill.description?.trim()) lines.push(`description: ${oneLine(skill.description)}`);
  lines.push("---", "", skill.instructions.trim(), "");
  return lines.join("\n");
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
