import { getValue } from './customCode';

// The recorded provider variables use this key in existing sites and providers.
export function collectionBindingKey(binding) {
    return JSON.stringify(binding, Object.keys(binding).sort());
}

export function getBindingValues(value, result = {}) {
    if (!value || typeof value !== 'object') return result;
    if (value.__wwtype) {
        result[collectionBindingKey(value)] = getValue(value);
        return result;
    }
    for (const item of Object.values(value)) getBindingValues(item, result);
    return result;
}
