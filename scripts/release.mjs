/**
 * Release helper — stamps CHANGELOG.md and package.json, verifies a release
 * is well-formed, and emits the GitHub release notes for one version.
 * Used by .github/workflows/release.yml (the one-button release lane) and by
 * maintainers locally. Node stdlib only.
 *
 *   node scripts/release.mjs check  <version> [pre-tag|post-tag]  # changelog/package/tag validation
 *   node scripts/release.mjs stamp  <version> [stable|edge]       # move Unreleased into a dated section, bump package.json
 *   node scripts/release.mjs notes  <version>                     # print the changelog body for that version
 *   node scripts/release.mjs plan   <version> [stable|edge]       # print tag/title/prerelease decision
 */

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const CHANNELS = new Set(["stable", "edge"]);

export function parseVersion(input) {
  const match = SEMVER.exec(String(input ?? "").trim());
  if (!match) {
    throw new Error(`Invalid version "${input}" — expected semver like 0.2.0 or 0.2.0-rc.1`);
  }
  const [, major, minor, patch, prerelease] = match;
  if (prerelease && /(?:^|\.)0\d/.test(prerelease)) {
    throw new Error(
      `Invalid prerelease "${prerelease}" — numeric identifiers must not have leading zeros`,
    );
  }
  return { major: +major, minor: +minor, patch: +patch, prerelease: prerelease ?? null };
}

export function versionString(v) {
  return `${v.major}.${v.minor}.${v.patch}${v.prerelease ? `-${v.prerelease}` : ""}`;
}

/**
 * Decide the git tag, release title, and prerelease flag for a version/channel.
 * Edge channel always produces a prerelease GitHub release, even on a plain
 * semver, so `gh` never marks it "latest". Stable requires a plain semver.
 */
export function planRelease(versionInput, channel = "stable") {
  const version = typeof versionInput === "string" ? parseVersion(versionInput) : versionInput;
  if (!CHANNELS.has(channel)) throw new Error(`Unknown channel "${channel}" — use stable or edge`);
  if (channel === "stable" && version.prerelease) {
    throw new Error(
      `Stable releases require a plain semver (got ${versionString(version)}); use channel=edge for prereleases`,
    );
  }
  const tag = `v${versionString(version)}`;
  const prerelease = channel === "edge" || Boolean(version.prerelease);
  return {
    tag,
    title: `Shiba ${versionString(version)}${channel === "edge" ? " (edge)" : ""}`,
    prerelease,
    channel,
  };
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Locate a `## [...]` heading line (never an inline mention). */
function headingMatch(changelog, label) {
  return changelog.match(new RegExp(`^## \\[${escapeRegex(label)}\\][^\\n]*$`, "m"));
}

/** Return the markdown body of `## [<version>] - <date>` section, or null. */
export function extractChangelogSection(changelog, version) {
  const body = typeof version === "string" ? version : versionString(version);
  const heading = headingMatch(changelog, body);
  if (!heading) return null;
  const bodyStart = heading.index + heading[0].length;
  const next = changelog.indexOf("\n## [", bodyStart);
  return changelog.slice(bodyStart + 1, next === -1 ? changelog.length : next).trim();
}

/** True when the Unreleased section carries at least one entry line. */
export function unreleasedHasEntries(changelog) {
  const heading = headingMatch(changelog, "Unreleased");
  if (!heading) throw new Error("CHANGELOG.md is missing a `## [Unreleased]` section");
  const start = heading.index + heading[0].length;
  const next = changelog.indexOf("\n## [", start);
  const section = changelog.slice(start, next === -1 ? changelog.length : next);
  return /^- \S/m.test(section);
}

/**
 * Move the Unreleased entries into a dated `## [<version>] - YYYY-MM-DD`
 * section and leave a fresh empty Unreleased heading. Throws when the version
 * already exists or Unreleased is empty (releasing nothing is a mistake).
 */
export function stampChangelog(changelog, version, date) {
  const body = versionString(version);
  if (extractChangelogSection(changelog, version) !== null) {
    throw new Error(`CHANGELOG.md already has a [${body}] section — pick the next version`);
  }
  if (!unreleasedHasEntries(changelog)) {
    throw new Error("CHANGELOG.md `## [Unreleased]` is empty — write the entries before releasing");
  }
  const heading = headingMatch(changelog, "Unreleased");
  const sectionStart = heading.index + heading[0].length;
  const next = changelog.indexOf("\n## [", sectionStart);
  const entries = changelog.slice(sectionStart, next === -1 ? changelog.length : next);
  const rest = next === -1 ? "\n" : changelog.slice(next);
  return `${changelog.slice(0, sectionStart)}\n\n## [${body}] - ${date}${entries}${rest}`;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

function cmdStamp(versionInput, channel = "stable") {
  const plan = planRelease(versionInput, channel);
  const version = parseVersion(versionInput);
  const changelog = readFileSync("CHANGELOG.md", "utf8");
  writeFileSync("CHANGELOG.md", stampChangelog(changelog, version, today()));
  const pkg = readJson("package.json");
  pkg.version = versionString(version);
  writeFileSync("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
  const selfhostPath = "packages/selfhost/package.json";
  const selfhost = readJson(selfhostPath);
  selfhost.version = versionString(version);
  writeFileSync(selfhostPath, `${JSON.stringify(selfhost, null, 2)}\n`);
  console.log(`Stamped ${plan.tag} in CHANGELOG.md, package.json, and packages/selfhost/package.json`);
}

export function releaseContentErrors({ changelog, pkgVersion, selfhostPkgVersion, versionInput, tagExists, mode = "pre-tag" }) {
  const version = parseVersion(versionInput);
  if (!["pre-tag", "post-tag"].includes(mode)) {
    throw new Error(`Unknown check mode "${mode}" — use pre-tag or post-tag`);
  }
  const errors = [];
  const body = extractChangelogSection(changelog, version);
  if (body === null) errors.push(`CHANGELOG.md has no [${versionString(version)}] section`);
  else if (!/^- \S/m.test(body))
    errors.push(`CHANGELOG.md [${versionString(version)}] section is empty`);
  if (pkgVersion !== versionString(version)) {
    errors.push(
      `package.json version is ${pkgVersion}, expected ${versionString(version)} — run release.mjs stamp`,
    );
  }
  if (selfhostPkgVersion !== undefined && selfhostPkgVersion !== versionString(version)) {
    errors.push(
      `packages/selfhost/package.json version is ${selfhostPkgVersion}, expected ${versionString(version)} — run release.mjs stamp`,
    );
  }
  if (mode === "pre-tag" && tagExists) errors.push(`git tag v${versionString(version)} already exists`);
  if (mode === "post-tag" && !tagExists) errors.push(`git tag v${versionString(version)} does not exist`);
  return errors;
}

function cmdCheck(versionInput, mode = "pre-tag") {
  const version = parseVersion(versionInput);
  const tag = spawnSync("git", ["tag", "--list", `v${versionString(version)}`], {
    encoding: "utf8",
  }).stdout.trim();
  const errors = releaseContentErrors({
    changelog: readFileSync("CHANGELOG.md", "utf8"),
    pkgVersion: readJson("package.json").version,
    selfhostPkgVersion: readJson("packages/selfhost/package.json").version,
    versionInput,
    tagExists: Boolean(tag),
    mode,
  });
  if (errors.length) {
    for (const e of errors) console.error(`  ✗ ${e}`);
    process.exit(1);
  }
  console.log(`v${versionString(version)} is release-ready`);
}

function cmdNotes(versionInput) {
  const body = extractChangelogSection(
    readFileSync("CHANGELOG.md", "utf8"),
    parseVersion(versionInput),
  );
  if (body === null) {
    console.error(`CHANGELOG.md has no [${versionInput}] section`);
    process.exit(1);
  }
  process.stdout.write(`${body}\n`);
}

function cmdPlan(versionInput, channel = "stable") {
  const plan = planRelease(versionInput, channel);
  for (const [k, v] of Object.entries(plan)) console.log(`${k}=${v}`);
}

function main(argv) {
  const [cmd, arg, arg2] = argv;
  if (cmd === "check") return cmdCheck(arg, arg2 ?? "pre-tag");
  if (cmd === "stamp") return cmdStamp(arg, arg2 ?? "stable");
  if (cmd === "notes") return cmdNotes(arg);
  if (cmd === "plan") return cmdPlan(arg, arg2 ?? "stable");
  console.error("usage: node scripts/release.mjs check|stamp|notes|plan <version> [stable|edge|pre-tag|post-tag]");
  process.exit(2);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`  ✗ ${error.message}`);
    process.exit(1);
  }
}
