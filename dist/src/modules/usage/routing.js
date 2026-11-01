import { tightestUsed } from "./burn.js";
import { effectivePriority } from "./forecast.js";
import { headroomPercent, orderedSlots, planRouting } from "./policy.js";
import { ROUTED_PROVIDERS } from "./pool.js";
import { errorText } from "./util.js";
/**
 * Applies blocks every time; moves the pin only when `allowPinChange` (a new-work
 * boundary) or when the pinned account is no longer usable at all, so a live
 * conversation keeps one account - and one warm prompt cache - for as long as it can.
 */
export async function routeProviders({ store, pool, now: clock, neededPercent }, options) {
    const config = store.config();
    if (!config.steering)
        return [];
    const now = clock();
    const snapshot = store.snapshot();
    let owned = store.owned().filter((block) => block.blockedUntil > now);
    const routing = store.routing();
    const reports = [];
    for (const provider of ROUTED_PROVIDERS) {
        let slots;
        try {
            slots = await pool.slots(provider);
        }
        catch {
            continue;
        }
        if (slots.length === 0)
            continue;
        if (slots.length === 1) {
            reports.push({ provider, at: now, actions: [], notes: [], usable: slots.map((s) => s.name), ...(slots[0] ? { pin: slots[0].name } : {}), pinReason: "only one account; nothing to route" });
            continue;
        }
        const accounts = new Map(snapshot.accounts.filter((a) => a.provider === provider).map((a) => [a.account, a]));
        const currentPin = slots.find((slot) => slot.pinned)?.name;
        const lastPin = routing.pins[provider];
        if (lastPin && currentPin && currentPin !== lastPin.name && routing.manualOverride[provider]?.name !== currentPin) {
            routing.manualOverride[provider] = { name: currentPin, since: now };
            store.appendEvent({ at: now, kind: "manual", provider, to: currentPin, reason: "pin changed outside omo-mods; respecting it" });
        }
        let manual = routing.manualOverride[provider];
        // The override stands for the pin the user chose. OmO's account command can clear or replace
        // that pin, and a re-login can replace the pinned account itself; then the override is stale.
        if (manual && manual.name !== currentPin) {
            if (currentPin === undefined) {
                delete routing.manualOverride[provider];
                store.appendEvent({ at: now, kind: "manual", provider, to: manual.name, reason: "manual pin no longer in place; priority routing resumed" });
                manual = undefined;
            }
            else {
                manual = routing.manualOverride[provider] = { name: currentPin, since: now };
                store.appendEvent({ at: now, kind: "manual", provider, to: currentPin, reason: "pin changed outside omo-mods; respecting it" });
            }
        }
        const needPercent = neededPercent(provider, currentPin);
        const cooledEntries = Object.entries(routing.cooled[provider] ?? {}).filter(([, until]) => until > now);
        const priority = effectivePriority(config.accountPriority[provider] ?? [], [...accounts.values()], config.autopilot);
        const plan = planRouting({
            provider,
            slots,
            accounts,
            priority,
            owned,
            paidPolicy: config.paidPolicy,
            needPercent,
            cooledUntil: new Map(cooledEntries),
            ...(currentPin === undefined ? {} : { currentPin }),
            now,
            softBlockMs: config.pollSeconds * 2_000,
            staleAfterMs: config.pollSeconds * 3_000,
        });
        for (const action of plan.actions) {
            try {
                await pool.apply(action);
            }
            catch (error) {
                store.appendEvent({ at: now, kind: "error", provider, to: action.name, reason: `could not ${action.kind}: ${errorText(error)}` });
                continue;
            }
            owned = owned.filter((b) => !(b.provider === provider && b.lane === action.lane && b.name === action.name));
            if (action.kind === "block") {
                const block = { provider, lane: action.lane, name: action.name, blockedUntil: action.blockedUntil, reason: action.reason, setAt: now };
                owned.push(block);
            }
            store.appendEvent({ at: now, kind: action.kind, provider, to: action.name, reason: action.reason });
        }
        if (config.routing === "priority") {
            try {
                await pool.setPriority(provider, orderedSlots(slots, priority).map((slot) => slot.name));
            }
            catch (error) {
                store.appendEvent({ at: now, kind: "error", provider, to: provider, reason: `could not record the priority order: ${errorText(error)}` });
            }
        }
        const pinUnusable = currentPin !== undefined && !plan.usable.includes(currentPin);
        const mayMove = config.routing === "priority" && !manual && (options.allowPinChange || pinUnusable || currentPin === undefined);
        let pin = currentPin;
        let switched = false;
        if (mayMove && plan.pin && plan.pin !== currentPin) {
            if (currentPin) {
                const previous = accounts.get(currentPin);
                if (previous && (headroomPercent(previous) ?? 100) < needPercent) {
                    const resetAt = tightestUsed(previous.windows)?.resetsAt ?? now + 3_600_000;
                    routing.cooled[provider] = { ...Object.fromEntries(cooledEntries), [currentPin]: resetAt };
                }
            }
            try {
                await pool.setPin(provider, plan.pin);
                routing.pins[provider] = { name: plan.pin, setAt: now, ...(currentPin === undefined ? {} : { previous: currentPin }) };
                pin = plan.pin;
                switched = true;
                store.appendEvent({
                    at: now,
                    kind: "switch",
                    provider,
                    ...(currentPin === undefined ? {} : { from: currentPin }),
                    to: plan.pin,
                    reason: plan.pinReason ?? "priority routing",
                });
            }
            catch (error) {
                store.appendEvent({ at: now, kind: "error", provider, to: plan.pin, reason: `could not pin: ${errorText(error)}` });
            }
        }
        reports.push({
            provider,
            at: now,
            actions: plan.actions,
            notes: plan.notes,
            usable: plan.usable,
            ...(pin === undefined ? {} : { pin }),
            ...(plan.pinReason === undefined ? {} : { pinReason: plan.pinReason }),
            needPercent,
            ...(manual ? { manualPin: manual.name } : {}),
            ...(switched ? { switched, ...(currentPin === undefined ? {} : { switchedFrom: currentPin }) } : {}),
        });
    }
    store.saveOwned(owned);
    store.saveRouting(routing);
    store.saveSnapshot({ ...store.snapshot(), steering: reports });
    return reports;
}
