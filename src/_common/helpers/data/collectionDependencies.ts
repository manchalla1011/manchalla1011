type Resource = { id: string; [key: string]: unknown };

/** Resolve the page's transitive dependencies without repeatedly serializing its closure. */
export function collectPageCollections<T extends Resource>({
    page,
    websiteWorkflows,
    collections,
    workflows,
    formulas,
    libraryComponents,
    getComponentElements,
}: {
    page: unknown;
    websiteWorkflows: unknown;
    collections: T[];
    workflows: Resource[];
    formulas: Resource[];
    libraryComponents: Resource[];
    getComponentElements: (id: string) => unknown;
}): T[] {
    const resources = new Map<string, Resource[]>();
    for (const resource of [...collections, ...workflows, ...formulas, ...libraryComponents]) {
        const entries = resources.get(resource.id) || [];
        entries.push(resource);
        resources.set(resource.id, entries);
    }
    if (!resources.size) return [];

    const findReferences = createReferenceFinder(resources);
    const components = new Set(libraryComponents.map(component => component.id));
    const visited = new Set<string>();
    const pending: string[] = [];
    const visit = (value: unknown) => {
        const serialized = JSON.stringify(value);
        if (!serialized) return;
        findReferences(serialized, id => {
            if (visited.has(id)) return;
            visited.add(id);
            pending.push(id);
        });
    };

    visit(page);
    visit(websiteWorkflows);
    for (let index = 0; index < pending.length; index++) {
        const id = pending[index];
        for (const resource of resources.get(id)!) visit(resource);
        if (components.has(id)) visit(getComponentElements(id));
    }
    return collections.filter(collection => visited.has(collection.id));
}

type Visit = (id: string) => void;

function createReferenceFinder(resources: ReadonlyMap<string, Resource[]>) {
    // IDs can occur anywhere inside formulas or custom code. For UUID-only
    // projects, each candidate has a hyphen at offset eight. Check the other
    // three separators before slicing, then require an exact registry match.
    const keys = [...resources.keys()];
    if (keys.every(id => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))) {
        return (text: string, visit: Visit) => {
            for (let i = text.indexOf('-', 8); i !== -1; i = text.indexOf('-', i + 1)) {
                if (text[i + 5] !== '-' || text[i + 10] !== '-' || text[i + 15] !== '-') continue;
                const id = text.slice(i - 8, i + 28);
                if (resources.has(id)) visit(id);
            }
        };
    }

    // Legacy IDs may contain punctuation, overlap or be prefixes of each other.
    const ids = keys.sort((left, right) => right.length - left.length);
    const prefixes = new Map(ids.map(id => [id, ids.filter(candidate => id.startsWith(candidate))]));
    const references = new RegExp(`(?=(${ids.map(id => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}))`, 'g');
    return (text: string, visit: Visit) => {
        for (const match of text.matchAll(references)) {
            for (const id of prefixes.get(match[1])!) visit(id);
        }
    };
}
