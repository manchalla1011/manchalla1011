import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [entryArgument, output, countArgument = '15'] = process.argv.slice(2);
if (!entryArgument || !output) throw new Error('Usage: node scripts/benchmark-integrations.mjs ENTRY OUTPUT [SAMPLES]');
const entry = pathToFileURL(path.resolve(entryArgument)).href;
const count = Number(countArgument);
if (!Number.isInteger(count) || count < 2 || count > 100) throw new Error('Samples must be between 2 and 100');
const cwd = await mkdtemp(path.join(tmpdir(), 'weweb-integration-startup-'));
const child = `
import { performance } from 'node:perf_hooks';
const workflow = { id: 'benchmark', trigger: 'ww-api', firstAction: 'respond', meta: { security: { accessRule: 'public' } }, actions: { respond: { id: 'respond', type: 'return-response', args: { body: { ok: true }, status: 200 } } } };
globalThis.fetch = async url => {
  if (url.endsWith('/workflows/match')) return Response.json({workflow, subWorkflows: {}, connections: {}, pathParams: {}, tableFormulaColumns: [], editorRuntime: { connections: {}, envVariables: { editor: {}, staging: {}, production: {} }, databaseSchemas: {} }});
  if (url.endsWith('/runtime-config')) return Response.json({connections: {}, envVariables: {editor: {}, staging: {}, production: {}}});
  return Response.json({});
};
const started = performance.now();
const {handler} = await import(${JSON.stringify(entry)});
const imported = performance.now();
globalThis.gc?.();
const startupRss = process.memoryUsage().rss;
const context = {getRemainingTimeInMillis: () => 30000};
function event(path, method='GET') { return {version:'2.0',rawPath:path,rawQueryString:'',headers:{'content-type':'application/json','ww-project-secret':'benchmark-project-secret'},requestContext:{http:{method,path,sourceIp:'127.0.0.1',protocol:'HTTP/1.1'},domainName:'localhost'},body:method==='POST'?'{}':undefined,isBase64Encoded:false}; }
const firstStarted=performance.now();
const first=await handler(event('/api/benchmark','POST'),context);
if(first.statusCode!==200 || JSON.parse(first.body).ok!==true) throw new Error('First workflow failed');
const firstEnded=performance.now();
const warm=[];
for(let i=0;i<20;i++){const t=performance.now();const r=await handler(event('/api/benchmark','POST'),context);if(r.statusCode!==200)throw new Error('Warm workflow failed');warm.push(performance.now()-t);}
warm.sort((a,b)=>a-b);
process.stdout.write('INTEGRATION_BENCH:'+JSON.stringify({importMs:imported-started,firstActionMs:firstEnded-firstStarted,importAndFirstActionMs:(imported-started)+(firstEnded-firstStarted),startupWallIncludingGcMs:firstEnded-started,startupRssBytes:startupRss,warmP50Ms:warm[10],warmP95Ms:warm[19]})+'\\n');
process.exit(0);
`;

try {
    const samples = [];
    for (let i = 0; i < count; i++) {
        const result = spawnSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', child], {
            cwd,
            env: {
                PATH: process.env.PATH,
                ENV: 'editor',
                NODE_ENV: 'test',
                WEWEB_ENV: 'test',
                WEWEB_BACK_URL: 'http://benchmark.test',
                WEWEB_PROJECT_ID: 'benchmark-project',
                WEWEB_PROJECT_SECRET: 'benchmark-project-secret',
            },
            encoding: 'utf8',
            timeout: 30_000,
            maxBuffer: 4 * 1024 * 1024,
        });
        if (result.status !== 0) throw new Error(`Benchmark child failed: ${result.stderr.slice(-3000)}`);
        const line = result.stdout.split('\n').find(value => value.startsWith('INTEGRATION_BENCH:'));
        if (!line) throw new Error('Missing benchmark result');
        samples.push(JSON.parse(line.slice('INTEGRATION_BENCH:'.length)));
    }
    const metrics = Object.fromEntries(
        Object.keys(samples[0]).map(key => {
            const values = samples.map(sample => sample[key]).sort((a, b) => a - b);
            return [
                key,
                { p50: values[Math.floor(count * 0.5)], p95: values[Math.min(count - 1, Math.floor(count * 0.95))] },
            ];
        })
    );
    const result = {
        entry: entryArgument,
        node: process.version,
        runtimeEnvironment: 'editor',
        method: 'Fresh local Node processes, compiled Lambda entry, synthetic upstream responses, no external API or database, 20 warm workflow calls per process; import+first-action excludes the forced GC used for RSS measurement',
        count,
        metrics,
        samples,
    };
    await writeFile(output, JSON.stringify(result, null, 2) + '\n');
    process.stdout.write(JSON.stringify({ count, metrics }) + '\n');
} finally {
    await rm(cwd, { recursive: true, force: true });
}
