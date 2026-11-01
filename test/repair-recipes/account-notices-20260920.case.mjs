import * as qa from "./fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const {
    emitAccountSwitch,
    subscribeAccountSwitch,
    formatAccountSwitchNotice,
} = await qa.load("dist/core/credential-pool/account-notices.js");

test("emitAccountSwitch delivers one event to every live observer", () => {
    const eventsA = [];
    const eventsB = [];
    const event = {
        type: "account_failover",
        provider: "openai-codex",
        from: "primary",
        to: "secondary",
        reason: "quota_exhausted",
        sessionId: "session-1",
        source: "rotation",
    };
    const unA = subscribeAccountSwitch((e) => eventsA.push(e));
    const unB = subscribeAccountSwitch((e) => eventsB.push(e));
    try {
        emitAccountSwitch(event);
        assert.deepEqual(eventsA, [event]);
        assert.deepEqual(eventsB, [event]);
    }
    finally {
        unA();
        unB();
    }
});

test("unsubscribe stops delivery for that observer but not its peers", () => {
    const eventsA = [];
    const eventsB = [];
    const first = { type: "account_failover", provider: "p", from: "a", to: "b", reason: "r" };
    const second = { type: "account_failover", provider: "p", from: "b", to: "c", reason: "r2" };
    const unA = subscribeAccountSwitch((e) => eventsA.push(e));
    subscribeAccountSwitch((e) => eventsB.push(e));
    emitAccountSwitch(first);
    unA();
    emitAccountSwitch(second);
    assert.deepEqual(eventsA, [first]);
    assert.deepEqual(eventsB, [first, second]);
});

test("formatAccountSwitchNotice renders the visible fallback line with reason and source", () => {
    const notice = formatAccountSwitchNotice({
        provider: "openai-codex",
        from: "primary",
        to: "secondary",
        reason: "auth_error",
        source: "rotation",
    });
    assert.equal(notice.title, "Account fallback: openai-codex/primary -> secondary");
    assert.match(notice.why, /Reason: auth_error/);
    assert.match(notice.why, /Source: rotation/);
});
