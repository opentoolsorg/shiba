/**
 * Mentions between two forms. The server stores and reads tokens
 * (`@agent:<id>`, `@user:<email>`). A person reads and writes `@Name`.
 */
export interface MentionMember {
  actorId: string;
  actorKind: "human" | "agent";
  displayName: string;
  userId: string;
  status?: "active" | "removed";
}

export interface MentionTarget {
  /** What the server parses. */
  token: string;
  /** What a person sees after the `@`. No two members of a room share one. */
  label: string;
  kind: "human" | "agent";
  /** The verified email of a person, or the ID of an employee. */
  address: string;
}

export interface MentionDirectory {
  /** In the order of the members. */
  targets: readonly MentionTarget[];
  /** The same targets, longest label first, so "Ava Smith" wins over "Ava". */
  longest: readonly MentionTarget[];
  /** Names that belong to a person who left, or to more than one member. They mention no one. */
  unclear: readonly string[];
  byToken: ReadonlyMap<string, MentionTarget>;
  /** Equal for two directories that give the same result. */
  key: string;
}

/** Same shapes as the server's parser. A user ID without a domain is a local development account. */
const TOKEN = /@(?:agent:[a-z0-9_-]{1,80}|user:[^\s@]+(?:@[^\s@]+)?)/iy;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}'"’”…]+$/;
/** The `@` is part of a word, an email address or a path. */
const INSIDE_BEFORE = /(?:[\p{L}\p{N}_/@]|[\p{L}\p{N}_][-+%])$/u;
/** The name goes on after its end: a longer word, an email address, a domain or a path such as "@shiba/shared". */
const INSIDE_AFTER = /^(?:[\p{L}\p{N}_@/]|[-.][\p{L}\p{N}])/u;
/** The first line of a code fence, also inside a quote or a list. */
const FENCE_START = /^[ \t]*(?:>[ \t]?)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(?:(`{3,})[^`]*|(~{3,}).*)$/;
const FENCE_END = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/;

/** The server ignores case in both kinds. */
const tokenKey = (token: string): string => token.toLowerCase();

/** A backtick in a name could make the text after it look like code. */
const withoutBackticks = (label: string): string => label.replace(/`/g, "'");

function plainLabel(member: MentionMember): string {
  const name = member.displayName.trim().replace(/\s+/g, " ");
  if (member.actorKind === "agent") return withoutBackticks(name || "AI employee");
  return withoutBackticks(name && name.toLowerCase() !== member.userId.toLowerCase() ? name : member.userId.split("@")[0] || member.userId);
}

function fullLabel(member: MentionMember, plain: string): string {
  return member.actorKind === "agent"
    ? `${plain} (AI employee ${member.actorId.slice("agent:".length).slice(-4)})`
    : `${plain} (${withoutBackticks(member.userId)})`;
}

/** Anyone can choose any name, so a shared name, or one that looks like an address, gets the verified part too. */
export function mentionDirectory(members: readonly MentionMember[]): MentionDirectory {
  const active = members.filter((member) => member.status !== "removed" &&
    member.actorId.startsWith(member.actorKind === "agent" ? "agent:" : "human:"));
  const count = (labels: readonly string[]) => {
    const counts = new Map<string, number>();
    for (const label of labels) counts.set(label.toLowerCase(), (counts.get(label.toLowerCase()) ?? 0) + 1);
    return (label: string) => counts.get(label.toLowerCase()) ?? 0;
  };
  const plainCount = count(active.map(plainLabel));
  const labelled = active.map((member) => {
    const label = plainLabel(member);
    return { member, label: plainCount(label) > 1 || label.includes("@") || /^(?:agent|user):/i.test(label) ? fullLabel(member, label) : label };
  });
  const labelCount = count(labelled.map(({ label }) => label));
  const targets = labelled.map(({ member, label }): MentionTarget => {
    const token = member.actorKind === "agent" ? `@${member.actorId}` : `@user:${member.userId}`;
    return {
      token,
      // Two labels can still be equal when a name copies the long form. The token cannot.
      label: labelCount(label) > 1 ? token.slice(1) : label,
      kind: member.actorKind,
      address: member.actorKind === "agent" ? member.actorId : member.userId,
    };
  });
  const labels = new Set(targets.map((target) => target.label.toLowerCase()));
  const unclear = [...new Set(members.map((member) => plainLabel(member).toLowerCase()))].filter((name) => !labels.has(name));
  return {
    targets,
    longest: [...targets].sort((a, b) => b.label.length - a.label.length),
    unclear,
    byToken: new Map(targets.map((target) => [tokenKey(target.token), target])),
    key: JSON.stringify([targets.map((target) => [target.token, target.label]), unclear]),
  };
}

export function mentionTarget(directory: MentionDirectory, token: string): MentionTarget | undefined {
  return directory.byToken.get(tokenKey(token));
}

/** Backtick spans in one paragraph. As in Markdown, a span ends at the same number of backticks. */
function addCodeSpans(text: string, from: number, to: number, ranges: Array<[number, number]>): void {
  const paragraph = text.slice(from, to);
  const runs = /\\[\\`]|`+/g;
  for (let start = runs.exec(paragraph); start; start = runs.exec(paragraph)) {
    if (start[0].startsWith("\\")) continue;
    const ends = /`+/g;
    ends.lastIndex = runs.lastIndex;
    let end = ends.exec(paragraph);
    while (end && end[0].length !== start[0].length) end = ends.exec(paragraph);
    if (!end) continue;
    ranges.push([from + start.index, from + ends.lastIndex]);
    runs.lastIndex = ends.lastIndex;
  }
}

/** Where the text is code. "@" there is a package or a handle in an example, and never a mention. */
function codeRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  if (!/`|~~~/.test(text)) return ranges;
  let paragraph = 0;
  let fence: { from: number; mark: string } | null = null;
  let at = 0;
  for (const line of text.split("\n")) {
    const next = at + line.length + 1;
    if (fence) {
      const mark = FENCE_END.exec(line)?.[1];
      if (mark?.startsWith(fence.mark)) {
        ranges.push([fence.from, next]);
        fence = null;
        paragraph = next;
      }
    } else {
      const start = FENCE_START.exec(line);
      if (start || !line.trim()) {
        addCodeSpans(text, paragraph, at, ranges);
        paragraph = next;
      }
      if (start) fence = { from: at, mark: start[1] ?? start[2] ?? "" };
    }
    at = next;
  }
  // An open fence goes on to the end of the text.
  if (fence) ranges.push([fence.from, at]);
  else addCodeSpans(text, paragraph, text.length, ranges);
  return ranges;
}

const isIn = (ranges: ReadonlyArray<[number, number]>, at: number): boolean => ranges.some(([from, to]) => at >= from && at < to);

function nameIsAt(text: string, at: number, name: string): boolean {
  const end = at + 1 + name.length;
  return text.slice(at + 1, end).toLowerCase() === name.toLowerCase() && !INSIDE_AFTER.test(text.slice(end, end + 3));
}

function labelAt(text: string, at: number, directory: MentionDirectory): MentionTarget | undefined {
  if (INSIDE_BEFORE.test(text.slice(Math.max(0, at - 3), at))) return undefined;
  const target = directory.longest.find(({ label }) => nameIsAt(text, at, label));
  // "@Sam Smith" is not for "Sam" when the chat knows another Sam Smith.
  return target && directory.unclear.some((name) => name.length > target.label.length && nameIsAt(text, at, name)) ? undefined : target;
}

function tokenAt(text: string, at: number, directory: MentionDirectory): { raw: string; target?: MentionTarget } | undefined {
  TOKEN.lastIndex = at;
  const raw = TOKEN.exec(text)?.[0];
  if (!raw) return undefined;
  const exact = mentionTarget(directory, raw);
  if (exact) return { raw, target: exact };
  const short = raw.replace(TRAILING_PUNCTUATION, "");
  const target = mentionTarget(directory, short);
  return target ? { raw: short, target } : { raw };
}

/** The server reads an address up to its last letter before a space, so in "@Asha's" the token needs a space after it. */
function afterToken(token: string, rest: string): string {
  const runsOn = /^@agent:/i.test(token) ? /^[a-z0-9_-]/i : /^\S*[\p{L}\p{N}@]/u;
  return runsOn.test(rest) ? `${token} ` : token;
}

/** `@Name` to tokens, for the server. Tokens typed by hand stay, and code stays as it is. */
export function encodeMentions(text: string, directory: MentionDirectory): string {
  const code = codeRanges(text);
  let result = "";
  let from = 0;
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", from)) {
    result += text.slice(from, at);
    if (isIn(code, at)) {
      from = at + 1;
      result += "@";
      continue;
    }
    const named = labelAt(text, at, directory);
    const typed = named ? undefined : tokenAt(text, at, directory);
    from = at + (named ? named.label.length + 1 : typed?.raw.length ?? 1);
    const token = named?.token ?? (typed?.target ? typed.raw : undefined);
    result += token ? afterToken(token, text.slice(from)) : text.slice(at, from);
  }
  return result + text.slice(from);
}

/** A message in parts: text, and the members it mentions. An unknown token and code stay text. */
export function splitMentions(text: string, directory: MentionDirectory): Array<string | MentionTarget> {
  const code = codeRanges(text);
  const parts: Array<string | MentionTarget> = [];
  let plain = "";
  let from = 0;
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", from)) {
    plain += text.slice(from, at);
    const found = tokenAt(text, at, directory);
    from = at + (found?.raw.length ?? 1);
    if (!found?.target || isIn(code, at) || INSIDE_BEFORE.test(text.slice(Math.max(0, at - 3), at))) {
      plain += text.slice(at, from);
      continue;
    }
    if (plain) parts.push(plain);
    plain = "";
    parts.push(found.target);
    // Hides the space that `afterToken` adds in "@Asha's".
    if (/^ ['’]\p{L}/u.test(text.slice(from, from + 4))) from += 1;
  }
  plain += text.slice(from);
  if (plain) parts.push(plain);
  return parts;
}

/** Tokens to `@Name`, for the composer. `encodeMentions` gives the same members back. */
export function decodeMentions(text: string, directory: MentionDirectory): string {
  let result = "";
  for (const part of splitMentions(text, directory).reverse()) {
    if (typeof part === "string") { result = part + result; continue; }
    const shown = `@${part.label}${result}`;
    // "@Ava" before " Smith" would read as "@Ava Smith", another member. Then the token stays.
    result = labelAt(shown, 0, directory) === part ? shown : afterToken(part.token, result) + result;
  }
  return result;
}

/** A message as plain text, for labels and previews. */
export function mentionsAsText(text: string, directory: MentionDirectory): string {
  return splitMentions(text, directory).map((part) => typeof part === "string" ? part : `@${part.label}`).join("");
}
