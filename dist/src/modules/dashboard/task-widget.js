/**
 * OmO's own subagent widget gives way only while the agent column that replaces it is on screen: the
 * setting alone is not enough, since the column may not have opened yet, is skipped in a compact
 * window, and is hidden while a pane is zoomed (the chat maximized).
 */
export function nativeTaskWidgetHidden(state) {
    return state.subagentPane && state.columnOpen && !state.zoomed && !state.compact;
}
/** Route the native producer at its shared UI boundary, not by repeatedly clearing its 250 ms redraw. */
export function routeTaskWidget(ui) {
    const original = ui.setWidget;
    const send = original.bind(ui);
    let hidden = false;
    let latest;
    const forward = (key, content, options) => {
        if (Array.isArray(content) || content === undefined)
            send(key, content, options);
        else
            send(key, content, options);
    };
    const routed = (key, content, options) => {
        if (key !== "omo-task")
            return forward(key, content, options);
        latest = { content, ...(options ? { options } : {}) };
        if (!hidden)
            forward(key, content, options);
    };
    ui.setWidget = routed;
    return {
        setHidden(next) {
            if (next === hidden)
                return;
            hidden = next;
            if (hidden)
                forward("omo-task", undefined);
            else if (latest)
                forward("omo-task", latest.content, latest.options);
        },
        dispose() {
            if (ui.setWidget !== routed)
                return;
            ui.setWidget = original;
            if (hidden && latest)
                forward("omo-task", latest.content, latest.options);
        },
    };
}
