import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [baselineArgument, outputArgument] = process.argv.slice(2);
if (!baselineArgument || !outputArgument)
    throw new Error('Usage: node scripts/benchmark-integration-builds.mjs BASELINE_SERVER OUTPUT_DIRECTORY');
const baseline = path.resolve(baselineArgument);
const current = fileURLToPath(new URL('../', import.meta.url));
const output = path.resolve(outputArgument);
await fs.mkdir(output, { recursive: true });
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'integration-bundles-'));
function run(command, args, cwd) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
        let log = '';
        child.stdout.on('data', chunk => {
            log += chunk;
        });
        child.stderr.on('data', chunk => {
            log += chunk;
        });
        child.on('error', reject);
        child.on('exit', code => (code === 0 ? resolve(log) : reject(new Error(log))));
    });
}
try {
    for (const [scenario, integrations] of Object.entries({
        core: ['ai-gateway', 'http-request', 'weweb', 'weweb-storage'],
        auth_postgresql: ['ai-gateway', 'http-request', 'weweb', 'weweb-storage', 'weweb-auth', 'postgresql'],
    })) {
        for (const [variant, source] of [
            ['before', baseline],
            ['after', current],
        ]) {
            const fixture = path.join(temporary, `${variant}-${scenario}`);
            await fs.mkdir(fixture);
            for (const entry of ['src', 'tsdown.config.ts', 'package.json'])
                await fs.cp(path.join(source, entry), path.join(fixture, entry), { recursive: true });
            await fs.symlink(await fs.realpath(path.join(current, 'node_modules')), path.join(fixture, 'node_modules'));
            const index =
                variant === 'before'
                    ? "import './registry.ts';\n" + integrations.map(id => `import './${id}/index.ts';`).join('\n')
                    : integrations.map((id, i) => `import integration${i} from './${id}/definition.ts';`).join('\n') +
                      '\nexport const integrationDefinitions = [' +
                      integrations.map((_, i) => `integration${i}`).join(', ') +
                      '];\n';
            await fs.writeFile(path.join(fixture, 'src/integrations/index.ts'), index);
            const buildLog = await run(
                path.join(fixture, 'node_modules/.bin/tsdown'),
                ['--entry', './src/index_lambda.ts'],
                fixture
            );
            await fs.writeFile(path.join(output, `${variant}-${scenario}-build.log`), buildLog);
            const result = path.join(output, `${variant}-${scenario}.json`);
            await run(
                process.execPath,
                [
                    path.join(current, 'scripts/benchmark-integrations.mjs'),
                    path.join(fixture, 'dist/index_lambda.mjs'),
                    result,
                    '15',
                ],
                fixture
            );
            const artifact = JSON.parse(await fs.readFile(result));
            console.log(
                `${variant} ${scenario}: import ${artifact.metrics.importMs.p50.toFixed(1)} ms, import+first action ${artifact.metrics.importAndFirstActionMs.p50.toFixed(1)} ms`
            );
        }
    }
} finally {
    await fs.rm(temporary, { recursive: true, force: true });
}
