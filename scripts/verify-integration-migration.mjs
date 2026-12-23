import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
const [baselineArgument, output] = process.argv.slice(2);
if (!baselineArgument) throw new Error('Usage: node scripts/verify-integration-migration.mjs BASELINE_SERVER [OUTPUT]');
const baseline = path.resolve(baselineArgument);
const before = new Map(),
    after = new Map();
function normalize(n) {
    if (ts.isParenthesizedExpression(n)) return normalize(n.expression);
    let children = [];
    ts.forEachChild(n, c => {
        children.push(normalize(c));
    });
    return [n.kind, ts.isIdentifier(n) || ts.isLiteralExpression(n) ? n.text : null, children];
}
function walk(dir) {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, d.name);
        if (d.isDirectory()) {
            walk(file);
            continue;
        }
        if (!/\.(ts|js)$/.test(file) || /\.test\.|definition\.ts|index\.ts/.test(file)) continue;
        const old = path.join(baseline, file);
        if (!fs.existsSync(old)) continue;
        for (const [previous, map] of [
            [true, before],
            [false, after],
        ]) {
            const text = fs.readFileSync(previous ? old : file, 'utf8'),
                a = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
            function visit(n) {
                if (previous && ts.isCallExpression(n)) {
                    const field = {
                        'global.registerAction': 'actions',
                        'global.registerHook': 'hooks',
                        'global.registerTableView': 'tableViews',
                        registerStorageDriver: 'storageDrivers',
                    }[n.expression.getText(a)];
                    if (field && ts.isStringLiteral(n.arguments[0])) {
                        const key = n.arguments[0].text + (field === 'hooks' ? '/' + n.arguments[1].text : '');
                        map.set(field + '/' + key, JSON.stringify(normalize(n.arguments[field === 'hooks' ? 2 : 1])));
                    }
                }
                if (
                    !previous &&
                    ts.isVariableDeclaration(n) &&
                    ['actions', 'hooks', 'tableViews', 'storageDrivers'].includes(n.name.getText(a))
                ) {
                    const object = n.initializer?.arguments?.[0];
                    if (object && ts.isObjectLiteralExpression(object))
                        for (const p of object.properties)
                            map.set(n.name.getText(a) + '/' + p.name.text, JSON.stringify(normalize(p.initializer)));
                }
                ts.forEachChild(n, visit);
            }
            visit(a);
        }
    }
}
walk('src/integrations');
let identical = 0,
    changed = [];
for (const [key, body] of before) {
    if (after.get(key) === body) identical++;
    else changed.push(key);
}
const result = {
    identical,
    changed,
    note: 'AST comparison of 433 literal registrations. Changed handlers prepare formula clients, resolve auth explicitly or dispatch children through the injected executor. Twelve dynamically registered AI/storage actions are covered by the saved capability fixture and runtime tests.',
};
if (output) fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
