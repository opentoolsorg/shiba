import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  extractChangelogSection,
  parseVersion,
  planRelease,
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
