// The editor window builds this registry instead of the integrations' runtime: their connections, instances and
// auth hooks only run in the canvas, and their SDKs would otherwise load with the editor (see vite.config.js).
export default {};
