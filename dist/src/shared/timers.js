let sink = () => undefined;
export function setBackgroundErrorSink(next) {
    sink = next;
}
function report(scope, error) {
    try {
        sink(scope, error);
    }
    catch {
        // The sink is the last line of defence; nothing left to report to.
    }
}
export function guarded(scope, fn) {
    return () => {
        try {
            const result = fn();
            if (result instanceof Promise)
                result.catch((error) => report(scope, error));
        }
        catch (error) {
            report(scope, error);
        }
    };
}
export function safeInterval(scope, fn, ms) {
    const timer = setInterval(guarded(scope, fn), ms);
    timer.unref?.();
    return timer;
}
export function safeTimeout(scope, fn, ms) {
    const timer = setTimeout(guarded(scope, fn), ms);
    timer.unref?.();
    return timer;
}
