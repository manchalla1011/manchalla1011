import { filterData, sortData, getValue } from '@/_common/helpers/code/customCode.js';
import { getBindingValues } from '@/_common/helpers/code/collectionBindings';
import { executeWorkflows } from '@/_common/helpers/data/workflows.js';

 
export default {
    /** @PUBLIC_API Live collections indexed by ID; pagination totals and data references are retained. */
    get collectionsById() {
        return wwLib.store.data.collections;
    },
    /** @PUBLIC_API Live collection registry; reads retain their reactive dependencies. */
    getCollections() {
        return wwLib.store.data.collections;
    },
    /** @PUBLIC_API Merge collection fields while preserving pagination totals and data identity. */
    setCollection(collection) {
        return wwLib.store.data.setCollection(collection);
    },
    getCollection(collectionId) {
        const collection = wwLib.store.data.collections[collectionId];
        if (!collection) {
            wwLib.wwLog.error(`Collection ${collectionId} not found`);
            return null;
        }

        return collection;
    },
    getCollectionPluginConfig(collectionId) {
        const collection = wwLib.wwCollection.getCollection(collectionId);
        if (!collection) return null;

        const plugin = collection.pluginId ? wwLib.store.websiteData.pluginsById[collection.pluginId] : null;

        if (!plugin) return null;

        const store = wwLib.store.componentBases;
        return store.configurations[`plugin-${plugin.id}`];
    },
    getCollectionQueryConfig(collectionId) {
        const collectionPluginConfig = wwLib.wwCollection.getCollectionPluginConfig(collectionId);
        return collectionPluginConfig?.editor?.collection?.queryConfig || null;
    },
    async _fetchCollection(
        id,
        {
            limit,
            offset,
         } = {}
    ) {
        const collection = wwLib.store.data.collections[id];
        const plugin = wwLib.store.websiteData.pluginsById[collection.pluginId];

        let fetchConfig = collection.config;
        const resolveLimit = () => limit || parseInt(getValue(collection.limit));

        /* wwFront:start */
        limit = resolveLimit();
        // Capture the provider variables before running the site's plugin hook.
        // A project expression may change its next result when evaluated.
        const variables = {
            ...getBindingValues(collection.config),
            ...getBindingValues(collection.filter),
            ...getBindingValues(collection.sort),
        };
        /* wwFront:end */
         if (collection.mode === 'dynamic') {
             let provider = wwLib.wwPlugins[plugin.namespace];
             const config = getValue(fetchConfig);
            const browserRest = plugin.namespace === 'restApi' && !config?.isThroughServer;
            const filter = getValue(collection.filter);
            const sort = getValue(collection.sort);

            const { data, error, total } =
                (provider._fetchCollection &&
                    (await provider._fetchCollection({
                        ...collection,
                        config,
                        offset,
                        limit,
                        filter,
                        sort,
                    }))) ||
                {};

            // Only a direct REST read owns a falsy response. Falling back would repeat the request,
            // including POSTs. Proxied REST and other providers use null to request a server read.
            if (browserRest && !error && data !== undefined && !Array.isArray(data)) {
                return { data, error, type: 'single', browserRest: true };
            }
            if (data || error) {
                 return Array.isArray(data)
                    ? {
                          total: total || data.length,
                          offset,
                          data,
                          type: 'collection',
                          error,
                       }
                    : { data, error, type: 'single' };
            }
        }
        /* wwFront:start */
        const { data: dataFromPreview } = await axios.post(
            `//${window.location.hostname}/ww/cms_data_sets/${id}/fetch?limit=${limit}&offset=${offset}`,
            { variables }
        );
        return dataFromPreview;
        /* wwFront:end */
     },
     async fetchCollection(id, { limit, offset, parameters = {} } = {}, workflowContext) {
 
        const currentNavigationId = wwLib.globalVariables._navigationId;
        try {
            const currentCollectionInfo = wwLib.store.data.collections[id];
            if (!currentCollectionInfo) return;
             wwLib.store.data.setCollectionFetching({
                id,
                isFetching: true,
            });
            await wwLib.wwPluginHelper.waitPluginsLoaded();
 
            offset = offset || 0;
            const newCollectionInfo = await this._fetchCollection(id, {
                limit,
                offset,
             });
             if (currentNavigationId !== wwLib.globalVariables._navigationId) {
                return;
            }

            if (!newCollectionInfo || typeof newCollectionInfo !== 'object') return;
            // TODO: here i suppose that total never changed, may need more algo later
            if (!newCollectionInfo.error && newCollectionInfo.type === 'collection') {
                let newData = newCollectionInfo.data;
                const queryConfig = wwLib.wwCollection.getCollectionQueryConfig(id) || {};
                if (currentCollectionInfo.mode === 'dynamic' && !queryConfig.hasNativePagination) {
                    newData = filterData(newData, currentCollectionInfo.filter);
                    newData = sortData(newData, currentCollectionInfo.sort);
                    newCollectionInfo.offset = 0;
                    newCollectionInfo.total = newData.length;
                } else {
                    if (
                        !currentCollectionInfo.data ||
                        !currentCollectionInfo.data.length ||
                        currentCollectionInfo.total !== newCollectionInfo.total
                    ) {
                        newData = new Array(newCollectionInfo.total).fill(null);
                        newData.splice(offset, newCollectionInfo.data.length, ...newCollectionInfo.data);
                    } else {
                        newData = [...currentCollectionInfo.data];
                        newData.splice(offset, newCollectionInfo.data.length, ...newCollectionInfo.data);
                    }
                }
                newCollectionInfo.data = newData;
            }

            const { browserRest, ...result } = newCollectionInfo;
            const collection = {
                ...currentCollectionInfo,
                ...result,
                error: newCollectionInfo.error || null,
            };

            if (typeof currentCollectionInfo.limit === 'object') {
                collection.limit = currentCollectionInfo.limit;
            }

            if (collection.error) {
                 executeWorkflows('on-collection-fetch-error', {
                    event: {
                        error: collection.error.message ? collection.error.message : collection.error,
                        collection: collection.config?.data,
                        collectionId: collection.id,
                        collectionName: collection.name,
                    },
                });
            }
            wwLib.store.data.setCollection(collection, { preserveSingleValue: browserRest });
             if (currentNavigationId === wwLib.globalVariables._navigationId) {
                wwLib.store.data.setCollectionFetching({ id, isFetching: false });
            }
        } catch (err) {
             if (currentNavigationId === wwLib.globalVariables._navigationId) {
                wwLib.store.data.setCollectionFetching({ id, isFetching: false });
            }
        } finally {
         }
    },
    updateCollection(
        collectionId,
        data,
        {
            updateType,
            updateIndex,
            updateBy = 'index',
            idKey,
            idValue,
            merge = false,
            refreshFilter = false,
            refreshSort = false,
        } = {}
    ) {
        const currentCollectionInfo = wwLib.store.data.collections[collectionId];
        let newData = updateType === 'delete' ? null : JSON.parse(JSON.stringify(data)); // prevent linking reference when binding variables
        let collectionData =
            updateType && Array.isArray(currentCollectionInfo.data) ? [...currentCollectionInfo.data] : newData;
        let index = updateIndex;
        if (updateBy === 'id') {
            index = collectionData.findIndex(item => item[idKey] === idValue);
            if (index === -1) {
                 throw new Error(`Item with id ${idValue} not found in collection ${collectionId}`);
            }
        }
        if (updateType === 'insert') {
            collectionData.splice(index, 0, newData);
        } else if (updateType === 'update') {
            if (merge) {
                collectionData[index] = Array.isArray(newData)
                    ? [...collectionData[index], ...newData]
                    : { ...collectionData[index], ...newData };
            } else {
                collectionData[index] = newData;
            }
        } else if (updateType === 'delete') {
            collectionData.splice(index, 1);
        }
        if (refreshFilter) collectionData = filterData(collectionData, currentCollectionInfo.filter);
        if (refreshSort) collectionData = sortData(collectionData, currentCollectionInfo.sort);
        wwLib.store.data.setCollection({
            id: collectionId,
            data: collectionData,
            total: collectionData.length,
        });
    },
 
    /**
     * @PUBLIC_API
     */
    async setOffset(collectionId, offset) {
        const collection = wwLib.store.data.collections[collectionId];
        const queryConfig = wwLib.wwCollection.getCollectionQueryConfig(collectionId) || {};
        if (collection.mode !== 'dynamic' || queryConfig.hasNativePagination) {
            await this.fetchCollection(collectionId, { offset });
        } else {
            // Re-writing the same data: a kept single value (false, 0, '') must stay as it is.
            await wwLib.store.data.setCollection({ ...collection, offset }, { preserveSingleValue: true });
        }
    },
    getPaginationOptions(collectionId) {
        return wwLib.store.data.resolvePaginationOptions(collectionId);
    },

    isCollection(value) {
        return value && !Array.isArray(value) && typeof value === 'object' && value.type === 'collection';
    },

    /**
     * @PUBLIC_API
     * @DEPRECATED
     */
    getCollectionData(...args) {
        wwLib.wwLog.warn(
            'wwLib.wwCollection.getCollectionData is DEPRECATED, use wwLib.wwUtils.getDataFromCollection instead.'
        );
        return wwLib.wwUtils.getDataFromCollection(...args);
    },
};

 