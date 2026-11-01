/**
 * OmO's native widgets that the agent column replaces: subagents (`omo-task`) and DAG / mass-ulw workflow runs
 * (`omo-dag`). Both draw below the editor; while the column shows them in their own sections they give way.
 */
export const ROUTED_WIDGETS = ["omo-task", "omo-dag"];
/**
 * OmO's own subagent widget gives way only while the agent column that replaces it is on screen: the
 * setting alone is not enough, since the column may not have opened yet, is skipped in a compact
 * window, and is hidden while a pane is zoomed (the chat maximized).
 */
export function nativeTaskWidgetHidden(state) {
    return state.subagentPane && state.columnOpen && !state.zoomed && !state.compact;
}
/** Route the native producers at their shared UI boundary, not by repeatedly clearing their redraws. */
export function routeTaskWidget(ui, keys = ROUTED_WIDGETS) {
    const original = ui.setWidget;
    const send = original.bind(ui);
    let hidden = false;
    const latest = new Map();
    const forward = (key, content, options) => {
        if (Array.isArray(content) || content === undefined)
            send(key, content, options);
        else
            send(key, content, options);
    };
    const routed = (key, content, options) => {
        if (!keys.includes(key))
            return forward(key, content, options);
        latest.set(key, { content, ...(options ? { options } : {}) });
        if (!hidden)
            forward(key, content, options);
    };
    const restore = () => {
        for (const [key, last] of latest)
            forward(key, last.content, last.options);
    };
    ui.setWidget = routed;
    return {
        setHidden(next) {
            if (next === hidden)
                return;
            hidden = next;
            if (hidden)
                for (const key of keys)
                    send(key, undefined);
            else
                restore();
        },
        dispose() {
            if (ui.setWidget !== routed)
                return;
            ui.setWidget = original;
            if (hidden)
                restore();
        },
    };
}
