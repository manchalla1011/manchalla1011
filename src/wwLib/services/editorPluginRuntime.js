// The editor window registers every installed plugin so that its settings, collection and action
// forms render, but it only initializes the plugins listed here. A plugin's onLoad can load scripts or
// run code chosen in the project (a tag manager container, a tracking snippet); in the editor window it
// would run with the builder's WeWeb session. Each plugin below needs onLoad for its forms, and its
// onLoad only creates the provider client from the saved settings. The canvas initializes every plugin.
// Checked on the active production builds (27 November 2026); WeWeb Auth on its main branch (28 November 2026).
export const EDITOR_INITIALIZED_PLUGINS = new Set([
    'f9ef41c3-1c53-4857-855b-f2f6a40b7186', // Supabase: forms read the OpenAPI schema and project info
    '1fa0dd68-5069-436c-9a7d-3b54c340f1fa', // Supabase Auth: role forms read the schema, admin client
    'cd33cf33-e29f-4e8c-ac26-b997fe507ce7', // Xano: forms use the metadata manager
    'f5856798-485d-47be-b433-d43d771c64e1', // Xano Auth: forms use the metadata manager
    '25f7986e-77b4-4072-8baf-502e749899af', // Algolia: the collection form lists indexes with the client
    '3e92b92c-ecab-4b06-b387-c891ae1f5e4e', // SmartSuite: forms list the loaded apps
    '6a64802c-52f8-4637-9932-580bf178aaa7', // WeWeb Auth: user and role panels address the project set by onLoad
]);

export function initializesInEditorWindow(plugin) {
    if (import.meta.env.WW_EDITOR_ROLE !== 'manager') return true;
    // A development bundle is the developer's own local code.
    return !!plugin.isDev || EDITOR_INITIALIZED_PLUGINS.has(plugin.id);
}
