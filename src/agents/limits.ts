import { getValue } from '../services/tmp/utils/input.js';

export type AgentLimitOperator =
    'over' | 'atLeast' | 'under' | 'between' | 'is' | 'isNot' | 'isOneOf' | 'before' | 'after' | 'inLessThan';

/** A rule on the calls of the tool it belongs to. */
export type AgentLimitDefinition = {
    id: string;
    /**
     * Without a condition, the limit applies to every call of the tool. A formula sees the call's inputs in
     * `context.parameters`; a Function gets them as parameters and reads what a formula cannot, such as a user's
     * total of the day. Both return why the limit applies to this call, or true, or nothing to let it through.
     * `reason` says what they check when they only return true, since their code cannot be shown to the model.
     */
    when?:
        | { parameter: string; operator: AgentLimitOperator; value?: unknown; ignoreIfEmpty?: boolean }
        | { formula: unknown; reason?: string }
        | { workflowId: string; reason?: string }
        | null;
    then: 'refuse' | 'ask';
    /** Where an `ask` is answered: in the conversation, by whoever talks to the agent (default), or outside it, through the approval workflows. */
    askIn?: 'chat' | 'outside';
    /** Outside the conversation, how long the call waits for an answer: 24 hours by default, until someone answers when null. */
    expiresInHours?: number | null;
    disabled?: boolean;
};

type LimitContext = {
    auth?: unknown;
    env?: string;
    resetLimitEnvNames?: string[];
    runFunction?: (workflowId: string, parameters: Record<string, unknown>) => Promise<unknown>;
};

const HOUR_MS = 3600 * 1000;

const toTime = (value: unknown) => new Date(value as string).getTime();
const toList = (value: unknown) => (Array.isArray(value) ? value : [value]).map(String);
// The model writes the values: CEO@acme.com or a trailing space must not get past an is or isOneOf on ceo@acme.com.
const toText = (value: unknown) => String(value).trim().toLowerCase();
const isEmpty = (value: unknown) =>
    value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length);
const isMissing = (value: unknown): boolean => isEmpty(value) || (Array.isArray(value) && value.some(isMissing));
const numbers = (a: unknown, b: unknown, test: (a: number, b: number) => boolean) =>
    Number.isNaN(Number(a)) || Number.isNaN(Number(b)) || test(Number(a), Number(b));

/** Whether the limit applies, or the reason it applies when its formula or Function gives one. */
async function matches(
    when: AgentLimitDefinition['when'],
    values: Record<string, unknown>,
    context: LimitContext,
    resetEnvNames: ReadonlySet<string>
): Promise<boolean | string> {
    if (!when) return true;
    if ('formula' in when || 'workflowId' in when) {
        try {
            let readsMissingEnv = false;
            const onEnvRead = resetEnvNames.size
                ? (name: string, value: string | undefined) => {
                      if (value === undefined && resetEnvNames.has(name.toUpperCase())) readsMissingEnv = true;
                  }
                : undefined;
            const result =
                'formula' in when
                    ? getValue(when.formula, { auth: context.auth, env: context.env, parameters: values }, onEnvRead)
                    : await context.runFunction(when.workflowId, values);
            if (readsMissingEnv) return true;
            return typeof result === 'string' ? result.trim() || false : !!result;
        } catch {
            // A guardrail fails closed: a condition that cannot be evaluated applies.
            return true;
        }
    }
    const expected = when.value;
    const actual = values[when.parameter];
    // Fails closed too, unless the builder lets an optional parameter through: a value missing on either side,
    // or that does not compare, applies the limit.
    if (isEmpty(actual) && when.ignoreIfEmpty) return false;
    if (isMissing(actual) || isMissing(expected)) return describeCondition(when, expected);
    // A list applies the limit when one of its values does: [allowed, refused] must not pass for the allowed one.
    // An object compares to nothing, so it applies the limit too.
    const items = Array.isArray(actual) ? actual.flat(Infinity) : [actual];
    return items.some(item => typeof item === 'object' || compare(when.operator, item, expected))
        ? describeCondition(when, expected)
        : false;
}

function compare(operator: AgentLimitOperator, actual: unknown, expected: unknown) {
    switch (operator) {
        case 'over':
            return numbers(actual, expected, (a, b) => a > b);
        case 'atLeast':
            return numbers(actual, expected, (a, b) => a >= b);
        case 'under':
            return numbers(actual, expected, (a, b) => a < b);
        case 'between': {
            const [min, max] = Array.isArray(expected) ? expected : [];
            return numbers(actual, min, (a, b) => a >= b) && numbers(actual, max, (a, b) => a <= b);
        }
        case 'is':
            return toText(actual) === toText(expected);
        case 'isNot':
            // An allow list ("refuse unless it is ok@acme.com"): only the exact value gets through.
            return String(actual) !== String(expected);
        case 'isOneOf':
            return toList(expected).map(toText).includes(toText(actual));
        case 'before':
            return numbers(toTime(actual), toTime(expected), (a, b) => a < b);
        case 'after':
            return numbers(toTime(actual), toTime(expected), (a, b) => a > b);
        case 'inLessThan':
            return numbers(toTime(actual) - Date.now(), Number(expected) * HOUR_MS, (a, b) => a >= 0 && a < b);
        default:
            return true;
    }
}

/**
 * The limits a call hits, given the inputs the tool will really run with. A refusal wins over a question, and a
 * question outside the conversation over one in it.
 */
export async function evaluateLimits(
    limits: AgentLimitDefinition[],
    values: Record<string, unknown>,
    context: LimitContext = {}
) {
    const active = limits.filter(limit => !limit.disabled);
    const resetEnvNames = new Set(context.resetLimitEnvNames);
    const results = await Promise.all(active.map(limit => matches(limit.when, values, context, resetEnvNames)));
    // Each limit hit carries why, in words: what the model and whoever is asked read.
    const hit = active.flatMap((limit, index) =>
        results[index]
            ? [{ ...limit, why: typeof results[index] === 'string' ? results[index] : describeLimit(limit.when) }]
            : []
    );
    return {
        refuse: hit.find(limit => limit.then === 'refuse'),
        ask: hit.find(limit => limit.then === 'ask' && limit.askIn !== 'outside'),
        askOutside: hit.find(limit => limit.then === 'ask' && limit.askIn === 'outside'),
    };
}

const OPERATOR_LABELS: Record<AgentLimitOperator, string> = {
    over: 'is over',
    atLeast: 'is at least',
    under: 'is under',
    between: 'is between',
    is: 'is',
    isNot: 'is not',
    isOneOf: 'is one of',
    before: 'is before',
    after: 'is after',
    inLessThan: 'is in less than',
};

/** The rule in words, for the model and for whoever is asked, with the value it was compared to. */
function describeCondition(when: { parameter: string; operator: AgentLimitOperator }, value: unknown) {
    const shown =
        when.operator === 'between'
            ? toList(value).join(' and ')
            : when.operator === 'inLessThan'
              ? `${value} hours`
              : toList(value).join(', ');
    return `${when.parameter} ${OPERATOR_LABELS[when.operator] || when.operator} ${shown}`;
}

/** Why a limit without a condition asks: it says nothing to a person, who only sees the call. */
export const EVERY_CALL = 'every call of this tool';

function describeLimit(when: AgentLimitDefinition['when']) {
    if (!when) return EVERY_CALL;
    return ('reason' in when && when.reason) || 'a condition set by the builder';
}
