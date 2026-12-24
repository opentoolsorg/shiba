import assert from "node:assert/strict";

export function validateContext({ stage, account, expectedAccount, head, checkout, pr, repository, operation }) {
  assert.match(stage, /^pr-[1-9]\d*$/, "Expected a PR stage");
  assert.match(expectedAccount ?? "", /^[a-f0-9]{32}$/, "Missing preview account allowlist");
  assert.equal(account, expectedAccount, "Unexpected Cloudflare account");
  assert.equal(stage, `pr-${pr.number}`, "Stage does not match PR");
  assert.equal(pr.headRepository?.nameWithOwner, repository, "Fork previews are forbidden");
  assert.ok(operation === "destroy" ? ["CLOSED", "MERGED"].includes(pr.state) : pr.state === "OPEN", "Unexpected PR state");
  if (operation !== "destroy") {
    assert.ok(pr.labels?.some((label) => label.name === "preview:deploy"), "Preview label removed");
    assert.match(head ?? "", /^[a-f0-9]{40}$/, "Missing exact head SHA");
    assert.equal(pr.headRefOid, head, "PR head changed");
    assert.equal(checkout, head, "Checkout does not match validated PR head");
  }
}
