import { expect, it, vi } from 'vitest';
import { evaluateEditorHints, runEditorHint } from './editorHints';

it('evaluates hints against the rendered content and assigns their section', () => {
    const inputs = {
        content: { buttonType: 'submit' },
        sidepanelContent: { content: { a: 1 } },
        boundProps: { b: true },
    };
    const workflowHint = vi.fn(content => (content.buttonType === 'submit' ? { header: 'Submit' } : false));
    expect(evaluateEditorHints({ editor: { workflowHint } }, inputs)).toEqual([
        { header: 'Submit', section: 'workflows' },
    ]);
    expect(workflowHint).toHaveBeenCalledWith(inputs.content, { a: 1 }, { b: true });
    expect(
        evaluateEditorHints({ editor: { hint: [{ header: 'A' }, { header: 'B', section: 'settings' }] } }, inputs)
    ).toEqual([
        { header: 'A', section: 'style' },
        { header: 'B', section: 'settings' },
    ]);
    expect(evaluateEditorHints({ editor: { workflowHint: () => false } }, inputs)).toEqual([]);
    expect(evaluateEditorHints(undefined, inputs)).toEqual([]);
});

it('runs a hint button: its own function or the component method it names', () => {
    const own = vi.fn();
    const execute = vi.fn();
    const hints = [{ button: { action: own } }, { button: { action: 'select', args: { x: 1 } } }, { header: 'none' }];
    runEditorHint(hints, 0, execute);
    expect(own).toHaveBeenCalled();
    runEditorHint(hints, 1, execute);
    expect(execute).toHaveBeenCalledWith('select', { x: 1 });
    expect(() => runEditorHint(hints, 2, execute)).toThrow('This hint has no action.');
});
