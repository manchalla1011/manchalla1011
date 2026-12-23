import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const server = fileURLToPath(new URL('../', import.meta.url));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'integration-chunks-'));
try {
    const entry = path.join(temporary, 'capabilities.ts');
    await fs.writeFile(
        entry,
        `import { integrationRuntime as runtime } from ${JSON.stringify(path.join(server, 'src/integrations/catalog.ts'))};
export async function loadAll() {
  let count = 0;
  for (const definition of runtime.definitions) {
    for (const field of ['actions', 'hooks', 'tableViews', 'storageDrivers']) {
      for (const loader of Object.values(definition[field] || {})) { await runtime.load(loader); count++; }
    }
    for (const route of [...(definition.http || []), ...(definition.webhooks || [])]) { await runtime.load(route.load); count++; }
    for (const field of ['binding', 'auth']) if (definition[field]) { await runtime.load(definition[field]); count++; }
  }
  return count;
}`
    );
    const result = spawnSync(
        path.join(server, 'node_modules/.bin/tsdown'),
        ['--entry', entry, '--out-dir', path.join(temporary, 'dist')],
        { cwd: server, encoding: 'utf8', timeout: 120000 }
    );
    if (result.status !== 0) throw new Error(result.stderr || result.stdout);
    const child = spawnSync(
        process.execPath,
        [
            '--input-type=module',
            '-e',
            `globalThis.fetch = () => {throw new Error('Unexpected provider I/O')}; const module = await import(${JSON.stringify(pathToFileURL(path.join(temporary, 'dist/capabilities.mjs')).href)}); console.log('CHUNK_SMOKE:' + await module.loadAll()); process.exit(0);`,
        ],
        {
            cwd: temporary,
            encoding: 'utf8',
            timeout: 30000,
            env: {
                PATH: process.env.PATH,
                ENV: 'production',
                WEWEB_PROJECT_ID: 'chunk-smoke',
                APP_URL: '["https://example.test"]',
            },
        }
    );
    if (child.status !== 0) throw new Error(child.stderr || child.stdout);
    console.log(child.stdout.split('\n').find(line => line.startsWith('CHUNK_SMOKE:')));
} finally {
    await fs.rm(temporary, { recursive: true, force: true });
}
