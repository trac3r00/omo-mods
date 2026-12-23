import { checkModel, selectedModels } from "./formal.js";
const MAX_CHECKS = 2;
export async function verify(plan, options) {
    const { check = checkModel, changed, active, stale, ...settings } = options;
    const rows = [];
    const run = async (model, contract) => {
        let result;
        try {
            result = await check(model, contract.python ? {
                ...settings, python: contract.python,
                beforeCoverage: async () => (!active || await active()) && !settings.signal?.aborted && !stale?.(),
            } : settings);
        }
        catch (error) {
            result = { status: "inconclusive", detail: error instanceof Error ? error.message : String(error) };
        }
        return { model, ...contract, ...result };
    };
    const pending = new Set();
    try {
        for (const [index, model] of selectedModels(plan.models, changed).entries()) {
            if (pending.size >= MAX_CHECKS)
                await Promise.race(pending);
            if ((active && !await active()) || settings.signal?.aborted)
                return;
            if (stale?.())
                throw new Error("inputs changed during verification; rerun");
            const contract = plan.contracts.get(model);
            if (!contract)
                throw new Error(`Missing contract: ${model}`);
            const job = run(model, contract).then(row => { rows[index] = row; }).finally(() => pending.delete(job));
            pending.add(job);
        }
    }
    finally {
        await Promise.all(pending);
    }
    if ((active && !await active()) || settings.signal?.aborted)
        return;
    if (stale?.())
        throw new Error("inputs changed during verification; rerun");
    const counts = { bounded: 0, violation: 0, inconclusive: 0, conformant: 0 };
    for (const row of rows)
        counts[row.status]++;
    const status = !rows.length ? "skipped" : counts.violation ? "violation" : counts.inconclusive ? "inconclusive"
        : !counts.conformant ? "bounded" : counts.bounded ? "passed" : "conformant";
    const summary = rows.length ? Object.entries(counts).filter(([key, n]) => key !== "conformant" || n).map(([key, n]) => `${n} ${key}`).join(", ") : "no mapped changes";
    const lines = rows.map(row => {
        const property = row.property ? ` contract=${row.property}` : "";
        const parts = row.combines.length ? ` combines=${row.combines.join(",")}` : "";
        const replay = row.replay ? ` replay=${row.replay}` : "";
        return `${row.engine} ${row.model} [${row.status}]${property}${parts}${replay} ${row.detail}`;
    });
    const text = [`unified-TLA [${status}] ${summary}`, ...lines].join("\n");
    return { status, rows, text };
}
