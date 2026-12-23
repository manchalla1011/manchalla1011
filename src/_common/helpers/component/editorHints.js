/**
 * The hints a component declares for its edition panel (`editor.hint`, or `editor.workflowHint` for the workflows
 * tab), evaluated against its rendered content. Hints can be functions of that content, so the canvas evaluates them.
 */
export function evaluateEditorHints(configuration, { content, sidepanelContent, boundProps }) {
    const editor = configuration?.editor || {};
    let hints = editor.hint || editor.workflowHint;
    hints = typeof hints === 'function' ? hints(content, sidepanelContent?.content || {}, boundProps) : hints;
    if (!hints) return [];
    return (Array.isArray(hints) ? hints : [hints]).map(hint => ({
        ...hint,
        // A workflowHint belongs to the workflows tab, any other hint to the style tab unless it names its section.
        section: hint?.section || (editor.workflowHint ? 'workflows' : 'style'),
    }));
}

/** Runs the button of a hint: its own function, or a method of the component it names. */
export function runEditorHint(hints, index, executeFunction) {
    const button = hints[index]?.button;
    if (typeof button?.action === 'function') return button.action();
    if (typeof button?.action === 'string') return executeFunction(button.action, button.args);
    throw new Error('This hint has no action.');
}
