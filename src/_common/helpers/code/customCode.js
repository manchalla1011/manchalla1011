import { createBindingTransforms } from './bindingTransforms';
import { computed } from 'vue';
import { isFile, isFileList } from '@/_common/helpers/code/filePayload.js';
import { _wwFormulas } from '@/_common/helpers/code/wwFormulas';
import { workflowFunctions } from '@/_common/helpers/code/workflows';
 import {
    isStaticRenderPermissionError,
    resolveStaticBinding,
    StaticRenderFatalError,
} from '@/_front/rendering/staticRenderingContext';

const AsyncFunction = async function () {}.constructor;

const ERROR_CODES = {
    UNEXPECTED_END_OF_FORMULA: "Unexpected token ';'",
};

class FormulaError extends Error {
    constructor(message, options = {}) {
        super(message);
        this.name = 'FormulaError';
        this.originalError = options.originalError;
        this.formulaCode = options.formulaCode;
        this.formulaType = options.formulaType;
    }
}

export const _collections = computed(() => {
    const collections = wwLib.store.data.collections;
    return Object.keys(collections).reduce((obj, key) => {
        const item = collections[key];
        obj[item.name] = item;
        obj[key] = item;
        return obj;
    }, {});
});

export const _formulas = computed(() =>
    Object.values(wwLib.store.data.formulas).reduce((obj, item) => {
        obj[item.name] = obj[item.id] = (...args) => {
             const names = (item.parameters || []).map(parameter => parameter.name || '').join(', ');
            return getValue({ ...item, __wwtype: item.type }, {}, { recursive: false, args: { names, value: args } });
        };
        return obj;
    }, {})
);

export const _pluginFormulas = computed(() => {
    return Object.values(wwLib.store.data.pluginFormulas).reduce((obj, item) => {
        if (!obj[item.pluginId]) obj[item.pluginId] = {};
        const plugin = wwLib.wwPlugins[item.pluginId];
        obj[item.pluginId][item.name] = (...args) => plugin[item.name].call(plugin, ...args);
        return obj;
    }, {});
});

export const _integrations = () => wwLib.store.integrations.getCodeBindings();

// eslint-disable-next-line no-unused-vars
export function evaluateCode({ code, filter, sort, __wwmap, throwError = false }, context, event, args) {
 
    try {
        const rawValue = new Function(
            'plugins',
            'collections',
            'formulas',
            'pluginFormulas',
            'wwFormulas',
            'variables',
            'pluginVariables',
            'globalContext',
            'integrations',
            'context',
            'event',
            ...(args?.names || '').split(', '),
            code
        )(
            wwLib.wwPlugins,
            _collections.value,
            _formulas.value,
            _pluginFormulas.value,
            _wwFormulas,
            wwLib.globalVariables.customCodeVariables,
            wwLib.wwPlugins,
            wwLib.globalContext,
            _integrations(),
            context,
            event,
            ...(args?.value || [])
        );
        return mapFilterSortData(rawValue, filter, sort, __wwmap, context, event, args, throwError);
    } catch (error) {
        throwStaticRenderPermissionError(error);
        const formulaError = new FormulaError(`Formula evaluation error: ${error.message}`, {
            originalError: error,
            formulaCode: code,
            formulaType: 'js',
        });
        if (throwError) throw formulaError;
        return { error: formulaError };
    }
}

// eslint-disable-next-line no-unused-vars
export async function executeCode(code, context, event, wwUtils) {
 
    try {
        return await new AsyncFunction(
            'plugins',
            'collections',
            'formulas',
            'pluginFormulas',
            'wwFormulas',
            'variables',
            'pluginVariables',
            'globalContext',
            'integrations',
            'utilsFunctions',
            'context',
            'event',
            'wwUtils',
            code
        )(
            wwLib.wwPlugins,
            _collections.value,
            _formulas.value,
            _pluginFormulas.value,
            _wwFormulas,
            wwLib.globalVariables.customCodeVariables,
            wwLib.wwPlugins,
            wwLib.globalContext,
            _integrations(),
            workflowFunctions,
            context,
            event,
            wwUtils
        );
    } catch (error) {
        wwLib.wwLog.error(error);
        throw new FormulaError(`Formula evaluation error: ${error.message}`, {
            originalError: error,
            formulaCode: code,
            formulaType: 'js',
        });
    }
}

// eslint-disable-next-line no-unused-vars
export function evaluateFormula({ code, filter, sort, __wwmap, throwError = false }, context, event, args) {
 
    try {
        const rawValue = new Function(
            'plugins',
            'collections',
            'formulas',
            'pluginFormulas',
            'wwFormulas',
            'variables',
            'pluginVariables',
            'globalContext',
            'integrations',
            'context',
            'event',
            ...(args?.names || '').split(', '),
            `return ${code}\n;`
        )(
            wwLib.wwPlugins,
            _collections.value,
            _formulas.value,
            _pluginFormulas.value,
            _wwFormulas,
            wwLib.globalVariables.customCodeVariables,
            wwLib.wwPlugins,
            wwLib.globalContext,
            _integrations(),
            context,
            event,
            ...(args?.value || [])
        );
        return mapFilterSortData(rawValue, filter, sort, __wwmap, context, event, args, throwError);
    } catch (error) {
        throwStaticRenderPermissionError(error);
        const message =
            error.message === ERROR_CODES.UNEXPECTED_END_OF_FORMULA ? 'Unexpected end of formula' : error.message;
        const formulaError = new FormulaError(`Formula evaluation error: ${message}`, {
            originalError: error,
            formulaCode: code,
            formulaType: 'f',
        });
        if (throwError) throw formulaError;
        return { error: formulaError };
    }
}

export function evaluateGlobalFormula(__wwformula, __wwcontext, parameters) {
     const __wwnames = parameters.map(parameter => parameter.label).join(', ');
    const throwError = !!__wwformula?.throwError;

    try {
        const args = parameters.map(parameter => parameter.value);
        const evaluate = __wwformula.type === 'f' ? evaluateFormula : evaluateCode;
        return evaluate(__wwformula, __wwcontext, null, { names: __wwnames, value: args });
    } catch (error) {
        throwStaticRenderPermissionError(error);
        if (error instanceof FormulaError) {
            if (throwError) throw error;
            return { error };
        }
        const message =
            error.message === ERROR_CODES.UNEXPECTED_END_OF_FORMULA ? 'Unexpected end of formula' : error.message;
        const formulaError = new FormulaError(`Formula evaluation error: ${message}`, {
            originalError: error,
            formulaCode: __wwformula.code,
            formulaType: __wwformula.type,
        });
        if (throwError) throw formulaError;
        return { error: formulaError };
    }
}

const { mapFilterSortData, filterData, sortData } = createBindingTransforms(
    getValue,
    value => wwLib.wwUtils.isEmpty(value),
 );
export { filterData, sortData };

export function getJsValue({ code, filter, sort, __wwmap, throwError = false }, context, event, args) {
    const { value } = evaluateCode({ code, filter, sort, __wwmap, throwError }, context, event, args);
    return value;
}
export function getFormulaValue({ code, filter, sort, __wwmap, throwError = false }, context, event, args) {
    const { value } = evaluateFormula({ code, filter, sort, __wwmap, throwError }, context, event, args);
    return value;
}

function throwStaticRenderPermissionError(error) {
    if (error instanceof StaticRenderFatalError) throw error;
    if (!isStaticRenderPermissionError(error)) return;
    throw new StaticRenderFatalError(`Static renderer permission denied: ${error.message}`, { cause: error });
}

export function getValue(
    rawValue,
    context,
    { event, recursive = true, defaultUndefined, args, throwError = false } = {}
) {
    const staticBinding = resolveStaticBinding(rawValue);
    if (staticBinding) return _.cloneDeep(staticBinding.value);

    if (rawValue === undefined) return _.cloneDeep(defaultUndefined);
    if (!rawValue) return rawValue;

    if (rawValue.__wwtype === 'd') {
        return rawValue.data.map(raw => getValue(raw, context, { event, args, throwError }));
    } else if (rawValue.__wwtype === 'f') {
        return getFormulaValue(
            {
                code: rawValue.code,
                filter: rawValue.filter,
                sort: rawValue.sort,
                __wwmap: rawValue.__wwmap,
                throwError,
            },
            context || {},
            event,
            args
        );
    } else if (rawValue.__wwtype === 'js') {
        return getJsValue(
            {
                code: rawValue.code,
                filter: rawValue.filter,
                sort: rawValue.sort,
                __wwmap: rawValue.__wwmap,
                throwError,
            },
            context || {},
            event,
            args
        );
    } else if (Array.isArray(rawValue) && recursive) {
        return rawValue.map(raw => getValue(raw, context, { event, args, throwError }));
    } else if (isFile(rawValue) || isFileList(rawValue)) {
        return rawValue;
    } else if (typeof rawValue === 'object' && recursive) {
        const value = {};
        Object.keys(rawValue).forEach(key => {
            value[key] = getValue(rawValue[key], context, { event, args, throwError });
        });
        return value;
    } else {
        return rawValue;
    }
}
