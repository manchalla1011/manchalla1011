import { integrationRuntime } from '../integrations/catalog.ts';

export async function getStorageDriver(type: string) {
    return integrationRuntime.resolveStorageDriver(type);
}

export default { getStorageDriver };
