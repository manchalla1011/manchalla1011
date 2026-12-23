import { get, isObject } from 'lodash-es';

export function createBindingTransforms(getValue, isEmpty, recordMappedRows) {
    function mapFilterSortData(rawValue, filter, sort, __wwmap, context, event, args, throwError = false) {
        let value = rawValue;
        if (Array.isArray(value)) {
            let data = value; // TODO: remove this when no side effects are expected
            if (filter) data = filterData(data, filter, context, event, args, throwError);
            if (sort) data = sortData([...data], sort, context, event, args, throwError);
            if (__wwmap) data = mapData(data, __wwmap, context, event, args, throwError);
            return { value: data, rawValue };
        } else if (isObject(value) && Array.isArray(value.data) && value.type === 'collection') {
            let data = value.data; // TODO: remove this when no side effects are expected
            if (filter) data = filterData(data, filter, context, event, args, throwError);
            if (sort) data = sortData([...data], sort, context, event, args, throwError);
            if (__wwmap) data = mapData(data, __wwmap, context, event, args, throwError);
            return { value: { ...value, data, total: data.length }, rawValue };
        }
        return { value, rawValue };
    }

    function sortData(data, sort, context, event, args, throwError = false) {
        if (!Array.isArray(data)) return data;
        const computedSort = getValue(sort, context, { event, args, throwError });
        data.sort((a, b) => {
            for (const elem of computedSort) {
                let result = 0;

                const path = elem?.field ?? elem?.key;
                const _a = path ? get(a, path) : undefined;
                const _b = path ? get(b, path) : undefined;

                let type = _a === null || _a === undefined ? (_b === null ? 'undefined' : typeof _b) : typeof _a;
                switch (type) {
                    case 'boolean':
                        result = _a == _b ? 0 : _a ? 1 : -1;
                        break;
                    case 'string':
                        result = (_a || '').localeCompare(_b || '');
                        break;
                    case 'number':
                        result = (_a || 0) > (_b || 0) ? 1 : (_a || 0) < (_b || 0) ? -1 : 0;
                        break;
                    case 'object':
                        result = JSON.stringify(_a || {}).localeCompare(JSON.stringify(_b || {}));
                        break;
                    case 'undefined':
                        if (_a === _b) {
                            result = 0;
                        } else if (_a === undefined) {
                            result = -1;
                        } else {
                            result = 1;
                        }
                        break;
                }
                if (elem.direction === 'DESC' && result) result *= -1;
                if (result) return result;
            }
            return 0;
        });

        return data;
    }

    function filterDataElem(elem, filter) {
        if (!isObject(filter)) return true;
        if (filter.if === false) return null;
        if (!filter.conditions || !filter.conditions.length) return null;
        if (!elem) return false;

        const filteredConditions = filter.conditions.filter(
            condition => !(condition.isEmptyIgnored && isEmpty(condition.value))
        );

        let result = null;
        for (const condition of filteredConditions) {
            let rCondition = null;
            if (condition.link) {
                rCondition = filterDataElem(elem, condition);
            } else {
                switch (condition.operator) {
                    case '$eq':
                        rCondition = elem[condition.field] === condition.value;
                        break;
                    case '$ne':
                        rCondition = elem[condition.field] !== condition.value;
                        break;
                    case '$lt':
                        rCondition = elem[condition.field] < condition.value;
                        break;
                    case '$gt':
                        rCondition = elem[condition.field] > condition.value;
                        break;
                    case '$lte':
                        rCondition = elem[condition.field] <= condition.value;
                        break;
                    case '$gte':
                        rCondition = elem[condition.field] >= condition.value;
                        break;
                    case '$iLike:contains':
                        if (typeof elem[condition.field] !== 'string' && typeof condition.value === 'string') {
                            rCondition = JSON.stringify(elem[condition.field] || '')
                                .toLowerCase()
                                .includes(condition.value.toLowerCase());
                        } else if (typeof condition.value === 'string') {
                            rCondition = elem[condition.field].toLowerCase().includes(condition.value.toLowerCase());
                        } else {
                            rCondition = false;
                        }
                        break;
                    case '$notILike:contains':
                        if (typeof elem[condition.field] !== 'string' && typeof condition.value === 'string') {
                            rCondition = !JSON.stringify(elem[condition.field] || '')
                                .toLowerCase()
                                .includes(condition.value.toLowerCase());
                        } else if (typeof condition.value === 'string') {
                            rCondition = !elem[condition.field].toLowerCase().includes(condition.value.toLowerCase());
                        } else {
                            rCondition = false;
                        }
                        break;
                    case '$iLike:startsWith':
                        rCondition =
                            typeof elem[condition.field] === 'string' && typeof condition.value === 'string'
                                ? elem[condition.field].toLowerCase().startsWith(condition.value.toLowerCase())
                                : false;
                        break;
                    case '$iLike:endsWith':
                        rCondition =
                            typeof elem[condition.field] === 'string' && typeof condition.value === 'string'
                                ? elem[condition.field].toLowerCase().endsWith(condition.value.toLowerCase())
                                : false;
                        break;
                    case '$eq:null':
                        rCondition =
                            elem[condition.field] == null ||
                            elem[condition.field] === '' ||
                            (isObject(elem[condition.field]) && !Object.keys(elem[condition.field]).length) ||
                            (Array.isArray(elem[condition.field]) && !elem[condition.field].length);
                        break;
                    case '$ne:null':
                        rCondition =
                            elem[condition.field] != null &&
                            elem[condition.field] !== '' &&
                            (!isObject(elem[condition.field]) || !!Object.keys(elem[condition.field]).length) &&
                            (!Array.isArray(elem[condition.field]) || !!elem[condition.field].length);
                        break;
                    case '$in':
                        rCondition = Array.isArray(condition.value) && condition.value.includes(elem[condition.field]);
                        break;
                    case '$notIn':
                        rCondition = Array.isArray(condition.value) && !condition.value.includes(elem[condition.field]);
                        break;
                    case '$overlap':
                        rCondition =
                            Array.isArray(condition.value) &&
                            Array.isArray(elem[condition.field]) &&
                            condition.value.some(val => elem[condition.field].includes(val));
                        break;
                    case '$notOverlap':
                        rCondition =
                            Array.isArray(condition.value) &&
                            Array.isArray(elem[condition.field]) &&
                            !condition.value.some(val => elem[condition.field].includes(val));
                        break;
                    case '$contains':
                        rCondition =
                            Array.isArray(condition.value) &&
                            Array.isArray(elem[condition.field]) &&
                            condition.value.every(val => elem[condition.field].includes(val));
                        break;
                    case '$has':
                        rCondition = elem[condition.field]?.[condition.value] != null;
                        break;
                    case '$hasNot':
                        rCondition = elem[condition.field]?.[condition.value] == null;
                        break;
                    case '$match':
                        rCondition =
                            stringToRegex(condition.value) &&
                            stringToRegex(condition.value).test(elem[condition.field]);
                        break;
                    case '$notMatch':
                        rCondition =
                            stringToRegex(condition.value) &&
                            !stringToRegex(condition.value).test(elem[condition.field]);
                        break;
                }
            }

            if (rCondition === null) continue;
            else if (result === null) result = rCondition;
            else result = filter.link === '$or' ? result || rCondition : result && rCondition;
        }

        return result;
    }

    function stringToRegex(str) {
        if (!str) return;
        const main = str.match(/\/(.+)\/.*/) && str.match(/\/(.+)\/.*/)[1] ? str.match(/\/(.+)\/.*/)[1] : '';
        const options = str.match(/\/.+\/(.*)/) && str.match(/\/.+\/(.*)/)[1] ? str.match(/\/.+\/(.*)/)[1] : '';

        return new RegExp(main, options);
    }

    function filterData(data, filter, context, event, args, throwError = false) {
        if (!Array.isArray(data)) return data;
        const computedFilter = getValue(filter, context, { event, args, throwError });
        return data.filter(elem => {
            const result = filterDataElem(elem, computedFilter);
            return result === null || result;
        });
    }

    function mapData(data, __wwmap, context, event, args, throwError = false) {
        if (!Array.isArray(data)) return data;
        const mapped = data.map((elem, index) => {
            const mappedElem = {};
            Object.keys(__wwmap).forEach(key => {
                mappedElem[key] = getValue(
                    __wwmap[key],
                    { ...context, mapping: { value: elem, index } },
                    { event, args, throwError }
                );
            });
            return mappedElem;
        });
        recordMappedRows?.(mapped, data[0]);
        return mapped;
    }

    return { mapFilterSortData, filterData, sortData };
}
