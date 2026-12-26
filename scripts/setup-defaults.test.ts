import assert from "node:assert/strict";
import test from "node:test";
import { accountChoices, chooseAccount, defaultWorkerHostname, FEATURE_PROMPTS, lockFirstWithoutAsking, MONITORING_DEFAULTS, pickAccountAnswer, subdomainOf } from "./setup-defaults.ts";

const a = "a".repeat(32);
const b = "b".repeat(32);

test("one Cloudflare account is picked without a question", () => {
  assert.deepEqual(chooseAccount([{ id: a, name: "Acme" }]), { account: { id: a, name: "Acme" } });
});

test("several accounts, or none, need the person", () => {
  assert.deepEqual(chooseAccount([{ id: a, name: "Acme" }, { id: b, name: "" }]), { choices: [{ id: a, name: "Acme" }, { id: b, name: b }] });
  assert.deepEqual(chooseAccount([]), { choices: [] });
});

test("rows without a valid account id are ignored", () => {
  assert.deepEqual(accountChoices([null, "x", { id: "ABC" }, { id: a.toUpperCase() }, { id: a, name: 7 }]), [{ id: a, name: a }]);
});

test("an account answer is a list number or an id", () => {
  const choices = [{ id: a, name: "Acme" }, { id: b, name: "Beta" }];
  assert.equal(pickAccountAnswer("2", choices), b);
  assert.equal(pickAccountAnswer(` ${a.toUpperCase()} `, choices), a);
  assert.equal(pickAccountAnswer("3", choices), undefined);
  assert.equal(pickAccountAnswer("0", choices), undefined);
  assert.equal(pickAccountAnswer("", choices), undefined);
});

test("the workers.dev subdomain names the default hostname", () => {
  assert.equal(subdomainOf({ subdomain: "Acme-Co" }), "acme-co");
  assert.equal(subdomainOf({ subdomain: "bad.value" }), undefined);
  assert.equal(subdomainOf(null), undefined);
  assert.equal(defaultWorkerHostname("acme-co"), "shiba-ai-coworker.acme-co.workers.dev");
});

test("lock-first is automatic only for a new Worker behind Access", () => {
  assert.equal(lockFirstWithoutAsking({ usesAccess: true, workerExists: false }), true);
  assert.equal(lockFirstWithoutAsking({ usesAccess: true, workerExists: true }), false);
  assert.equal(lockFirstWithoutAsking({ usesAccess: false, workerExists: false }), false);
});

test("optional prompts never ask for a secret value", () => {
  for (const [name] of [...FEATURE_PROMPTS, ...MONITORING_DEFAULTS]) {
    assert.doesNotMatch(name, /TOKEN|SECRET|KEY$|PASSWORD/, name);
  }
});
