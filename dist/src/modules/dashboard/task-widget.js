/** Installed omo-task owns omo-task and omo-dag (team mode included); the engine's todotools owns todo-sidebar. */
export const ROUTED_WIDGETS = ["omo-task", "omo-dag", "todo-sidebar"];
/** Capture at the producer boundary so hidden redraws never reappear below the editor. */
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
