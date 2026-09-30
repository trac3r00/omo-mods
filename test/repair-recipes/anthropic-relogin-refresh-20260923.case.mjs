import * as qa from "./fixture.mjs";
// Regression: anthropic-subscription re-login refresh must persist (omo#7084 path).
//
// RED before the mergeProvidedPool fix: a same-name refreshed slot is dropped by
// the store merge, so a successful /login leaves the auth-blocked account (and
// its revoked token) in place and the account stays "blocked until re-login".
//
// Run: node --test test/repair-recipes/anthropic-relogin-refresh-20260923.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

const PI_AI =
  qa.enginePath("node_modules/@earendil-works/pi-ai/dist/auth/pool/slots.js");
const EXT_ACCOUNTS =
  qa.root + "/dist/core/extensions/builtin/anthropic-subscription/accounts.js";

const { appendLoginSlot } = await import(PI_AI);
const { upsertAccount } = await import(EXT_ACCOUNTS);

const SENTINEL = {
  access: "claude-sdk-oauth-managed",
  refresh: "claude-sdk-oauth-managed",
  expires: 4102444800000,
};

const slot = (name, tag, extra = {}) => ({
  name,
  access: `${tag}-access`,
  refresh: `${tag}-refresh`,
  expires: 1000,
  source: "login",
  ...extra,
});

function storedPool() {
  return {
    type: "oauth",
    ...SENTINEL,
    accounts: [
      slot("default", "old", { blockReason: "auth_error" }),
      slot("other", "other", { expires: 5000 }),
    ],
  };
}

test("re-login refresh of an existing name replaces the stored slot", () => {
  const stored = storedPool();
  const providerResult = upsertAccount(stored, slot("default", "fresh", { expires: 9999 }));
  const merged = appendLoginSlot(stored, providerResult);
  const account = merged.accounts.find((entry) => entry.name === "default");
  assert.equal(account.access, "fresh-access");
  assert.equal(account.refresh, "fresh-refresh");
  assert.equal(account.expires, 9999);
  assert.equal(account.blockReason, undefined, "block stamp must be lifted by the refresh");
});

test("stored-only entries survive a same-name refresh", () => {
  const stored = storedPool();
  const providerResult = upsertAccount(stored, slot("default", "fresh", { expires: 9999 }));
  const merged = appendLoginSlot(stored, providerResult);
  const other = merged.accounts.find((entry) => entry.name === "other");
  assert.equal(other.access, "other-access");
  assert.equal(other.expires, 5000);
});

test("a new account name still appends", () => {
  const stored = storedPool();
  const providerResult = upsertAccount(stored, slot("login-2", "fresh", { expires: 9999 }));
  const merged = appendLoginSlot(stored, providerResult);
  assert.deepEqual(
    merged.accounts.map((entry) => entry.name),
    ["default", "other", "login-2"],
  );
  assert.equal(merged.accounts.at(-1).access, "fresh-access");
});

test("flat-credential logins keep appending a generated slot (unchanged path)", () => {
  const stored = storedPool();
  const flat = { type: "oauth", access: "flat-access", refresh: "flat-refresh", expires: 4242 };
  const merged = appendLoginSlot(stored, flat);
  assert.equal(merged.accounts.length, stored.accounts.length + 1);
  const added = merged.accounts.at(-1);
  assert.match(added.name, /^login-\d+$/);
  assert.equal(added.access, "flat-access");
});
