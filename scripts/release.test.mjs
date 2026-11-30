import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  extractChangelogSection,
  parseVersion,
  planRelease,
  releaseContentErrors,
  stampChangelog,
  unreleasedHasEntries,
  versionString,
} from "./release.mjs";

const SAMPLE = `# Changelog

- While a PR is open, describe changes under \`## [Unreleased]\` in groups.
- The release workflow moves \`Unreleased\` into a dated \`## [x.y.z]\` section.

## [Unreleased]

### Added
- A new thing.
- Another thing.

## [0.1.0] - 2026-11-29

### Added
- Baseline entry.
`;

test("parseVersion accepts strict semver and prerelease tags", () => {
  assert.deepEqual(parseVersion("0.2.0"), { major: 0, minor: 2, patch: 0, prerelease: null });
  assert.equal(versionString(parseVersion("1.4.9-rc.1")), "1.4.9-rc.1");
});

test("parseVersion rejects non-semver and zero-padded numeric prereleases", () => {
  for (const bad of ["v1.0.0", "1.0", "1.0.0-01", "", "latest"]) {
    assert.throws(() => parseVersion(bad), /Invalid/);
  }
  assert.equal(parseVersion("0.2.0 ").patch, 0);
});

test("planRelease marks edge releases as prereleases even on plain semver", () => {
  assert.deepEqual(planRelease("0.2.0", "edge"), {
    tag: "v0.2.0",
    title: "Shiba 0.2.0 (edge)",
    prerelease: true,
    channel: "edge",
  });
  assert.equal(planRelease("0.2.0-rc.1", "edge").prerelease, true);
  assert.equal(planRelease("0.2.0", "stable").prerelease, false);
});

test("planRelease refuses stable prerelease versions and unknown channels", () => {
  assert.throws(() => planRelease("0.2.0-rc.1", "stable"), /channel=edge/);
  assert.throws(() => planRelease("0.2.0", "nightly"), /Unknown channel/);
});

test("extractChangelogSection returns one version body and stops at the next", () => {
  assert.match(extractChangelogSection(SAMPLE, "0.1.0"), /Baseline entry/);
  assert.doesNotMatch(extractChangelogSection(SAMPLE, "0.1.0"), /Unreleased/);
  assert.equal(extractChangelogSection(SAMPLE, "9.9.9"), null);
});

test("stampChangelog moves Unreleased entries into a dated section", () => {
  const next = stampChangelog(SAMPLE, parseVersion("0.2.0"), "2026-12-01");
  assert.match(
    next,
    /## \[Unreleased\]\n\n## \[0\.2\.0\] - 2026-12-01\n\n### Added\n- A new thing/,
  );
  assert.match(next, /## \[0\.1\.0\] - 2026-11-29/);
  assert.equal(unreleasedHasEntries(next), false);
});

test("stampChangelog refuses duplicate versions and empty Unreleased", () => {
  assert.throws(() => stampChangelog(SAMPLE, parseVersion("0.1.0"), "2026-12-01"), /already has/);
  const empty = SAMPLE.replace("- A new thing.\n- Another thing.\n", "");
  assert.throws(() => stampChangelog(empty, parseVersion("0.2.0"), "2026-12-01"), /empty/);
});

test("release content validation separates pre-tag and post-tag tag expectations", () => {
  const changelog = stampChangelog(SAMPLE, parseVersion("0.2.0"), "2026-12-01");
  const base = { changelog, pkgVersion: "0.2.0", versionInput: "0.2.0" };
  assert.deepEqual(releaseContentErrors({ ...base, tagExists: true, mode: "pre-tag" }), [
    "git tag v0.2.0 already exists",
  ]);
  assert.deepEqual(releaseContentErrors({ ...base, tagExists: false, mode: "post-tag" }), [
    "git tag v0.2.0 does not exist",
  ]);
  assert.deepEqual(releaseContentErrors({ ...base, tagExists: true, mode: "post-tag" }), []);
  assert.deepEqual(releaseContentErrors({ ...base, selfhostPkgVersion: "0.1.0", tagExists: true, mode: "post-tag" }), [
    "packages/selfhost/package.json version is 0.1.0, expected 0.2.0 — run release.mjs stamp",
  ]);
});

test("release workflow validates inputs before mutation and never interpolates them into shell", () => {
  const workflow = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
  assert.match(workflow, /Validate inputs and plan the release[\s\S]*Stamp CHANGELOG/);
  assert.match(workflow, /pre-tag[\s\S]*Commit and tag the release[\s\S]*post-tag/);
  assert.match(workflow, /id-token:\s*write/);
  assert.match(workflow, /build-source-release[\s\S]*gh release upload[\s\S]*npm publish/);
  assert.match(workflow, /npm_tag=latest[\s\S]*RELEASE_CHANNEL" = "edge"[\s\S]*npm_tag=edge/);
  assert.match(workflow, /npm pack --dry-run --json/);
  const lines = workflow.split("\n");
  const shells = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^ {8}run:/.test(lines[i])) continue;
    const shell = [lines[i]];
    if (lines[i].endsWith("|")) {
      for (i += 1; i < lines.length && /^ {10}\S/.test(lines[i]); i++) shell.push(lines[i]);
      i--;
    }
    shells.push(shell.join("\n"));
  }
  assert.ok(shells.length > 0);
  for (const shell of shells) {
    assert.doesNotMatch(shell, /\$\{\{\s*inputs\./);
  }
});

test("the checked-in changelog has an Unreleased section and the package version is released", () => {
  const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  assert.match(changelog, /## \[Unreleased\]/);
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.notEqual(
    extractChangelogSection(changelog, pkg.version),
    null,
    `CHANGELOG.md needs a [${pkg.version}] section`,
  );
});
