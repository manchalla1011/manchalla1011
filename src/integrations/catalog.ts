import { integrationDefinitions } from './index.ts';
import { createIntegrationRuntime } from './runtime.ts';

export const integrationRuntime = createIntegrationRuntime(integrationDefinitions);
