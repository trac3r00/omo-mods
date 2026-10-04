import { currentTier, discountPercentOff, secondsUntilNextChange } from "../proxy/pricing.js";
import { formatLocalTime, humanDuration } from "../proxy/time.js";
function price(value) {
    return `$${value.toFixed(value < 1 ? 4 : 2)}/M`;
}
function discountLabel(percent) {
    if (percent === undefined)
        return "price unknown";
    if (percent <= 0)
        return "list price";
    return `-${percent}%`;
}
function windowHead(line) {
    if (line.tier === "unknown")
        return "pricing window unknown";
    if (line.standingDiscountPercent !== undefined && line.standingDiscountPercent > 0) {
        return `${discountLabel(line.standingDiscountPercent)} standing discount`;
    }
    const percent = discountPercentOff(line.currentInputUsdPerMillion, line.baseInputUsdPerMillion);
    return percent !== undefined && percent > 0 ? `${discountLabel(percent)} now${line.tier === "normal" ? " (peak window)" : ""}` : discountLabel(percent);
}
function nextLabel(line, timeZone) {
    if (!line.nextChangeAt)
        return undefined;
    const percent = line.nextInputUsdPerMillion !== undefined ? discountPercentOff(line.nextInputUsdPerMillion, line.baseInputUsdPerMillion) : undefined;
    const timing = `${formatLocalTime(line.nextChangeAt, timeZone)}${line.retryAfterSeconds !== undefined ? ` (in ${humanDuration(line.retryAfterSeconds)})` : ""}`;
    return percent !== undefined && percent > 0 ? `then ${discountLabel(percent)} at ${timing}` : `next change ${timing}`;
}
export function openGatewayWindowLines(prices, gatedIds = [], now = Date.now()) {
    const ids = new Set([...prices].filter(([, model]) => model.scheduled).map(([id]) => id));
    for (const id of gatedIds)
        ids.add(id);
    return [...ids].sort((a, b) => a.localeCompare(b)).flatMap((id) => {
        const model = prices.get(id);
        if (!model)
            return [{ model: id, tier: "unknown", baseInputUsdPerMillion: 0, currentInputUsdPerMillion: 0, currentOutputUsdPerMillion: 0 }];
        const tier = currentTier(model);
        const changeAt = model.next?.at;
        const remaining = secondsUntilNextChange(model, now);
        return [{
                model: id,
                tier,
                baseInputUsdPerMillion: model.baseInputUsdPerMillion,
                currentInputUsdPerMillion: model.current.inputUsdPerMillion,
                currentOutputUsdPerMillion: model.current.outputUsdPerMillion,
                ...(model.next ? { nextInputUsdPerMillion: model.next.inputUsdPerMillion } : {}),
                ...(changeAt ? { nextChangeAt: changeAt } : {}),
                ...(remaining !== undefined ? { retryAfterSeconds: remaining } : {}),
            }];
    });
}
export function formatOpenGatewayStatus(input) {
    const lines = [
        input.balance
            ? `Balance: ${input.balance.currency} ${input.balance.balance.toFixed(2)}${input.balance.plan ? ` (${input.balance.plan})` : ""}${input.balance.stale ? " (stale)" : ""}`
            : "Balance unavailable",
        `Proxy: ${input.proxy?.running ? `running${input.proxy.url ? ` at ${input.proxy.url}` : ""}` : "not running (omo-extension proxy start)"}`,
    ];
    for (const line of input.lines) {
        const next = nextLabel(line, input.timeZone);
        lines.push(`${line.model}: ${windowHead(line)} - ${price(line.currentInputUsdPerMillion)} in, ${price(line.currentOutputUsdPerMillion)} out${next ? `; ${next}` : ""}`);
    }
    return lines.join("\n");
}
export function formatOpenGatewayPrices(prices, filter, timeZone) {
    const needle = filter?.toLocaleLowerCase();
    const selected = [...prices].filter(([id, model]) => needle
        ? id.toLocaleLowerCase().includes(needle)
        : model.scheduled || id.toLocaleLowerCase().split(/[/-]/).includes("ultrafast"));
    return selected.sort(([a], [b]) => a.localeCompare(b)).map(([id, model]) => {
        const tier = currentTier(model);
        const current = discountPercentOff(model.current.inputUsdPerMillion, model.baseInputUsdPerMillion);
        const head = model.scheduled
            ? tier === "unknown" ? "pricing window unknown" : `${discountLabel(current)} now${tier === "normal" ? " (peak window)" : ""}`
            : model.discountPercent !== undefined && model.discountPercent > 0 ? `-${model.discountPercent}% standing discount` : discountLabel(current);
        const next = model.next && model.next.at && tier !== "unknown"
            ? `; then ${discountLabel(discountPercentOff(model.next.inputUsdPerMillion, model.baseInputUsdPerMillion))} at ${formatLocalTime(model.next.at, timeZone)}`
            : "";
        return `${id}: ${head} - ${price(model.current.inputUsdPerMillion)} in, ${price(model.current.outputUsdPerMillion)} out${next}`;
    }).join("\n") || "No matching OpenGateway models";
}
