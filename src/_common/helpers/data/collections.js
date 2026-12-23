 
export async function fetchNonStaticCollectionsData() {
    const navigationId = wwLib.globalVariables._navigationId;
     /* wwFront:start */
    await _fetchNonStaticCollectionsData(Object.values(wwLib.store.data.collections), navigationId);
    /* wwFront:end */
}

export async function _fetchNonStaticCollectionsData(
    allCollections,
    navigationId = wwLib.globalVariables._navigationId
) {
    if (navigationId !== wwLib.globalVariables._navigationId) return;
    const collectionsToFetch = allCollections.filter(collection => {
        const _collection = wwLib.store.data.collections[collection.id];
        return (
            _collection && _collection.mode !== 'static' && !_collection.isFetched && _collection.config?.isAutoFetch
        );
    });
    const collections = collectionsToFetch.filter(collection => {
        const collectionStr = JSON.stringify(collection);
        return !collectionsToFetch
            .filter(item => item.id !== collection.id)
            .find(item => collectionStr.includes(item.id));
    });
    if (!collections.length) return;

    await Promise.all(
        collections.map(collection => {
             return wwLib.wwCollection.fetchCollection(collection.id);
        })
    );

    await _fetchNonStaticCollectionsData(allCollections, navigationId);
}

export function resetCollections(resetPersistant) {
    const collections = Object.values(wwLib.store.data.collections);
    for (const collection of collections) {
        if (collection.mode === 'static') {
             continue;
        }
        wwLib.store.data.setCollectionFetching({
            id: collection.id,
            isFetching: false,
            isFetched: collection.isFetched,
        });
        if (
            !resetPersistant &&
            collection.config &&
            collection.config.isPersistentOnNav &&
            (collection.isFetched || collection.isFetching)
        )
            continue;
        wwLib.store.data.setCollection({
            ...collection,
            data: collection.type === 'collection' ? [] : {},
            total: 0,
        });
        wwLib.store.data.setCollectionFetching({ id: collection.id, isFetching: false, isFetched: false });
    }
}

 