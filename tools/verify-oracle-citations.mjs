#!/usr/bin/env node
// Fail when a compatibility document cites an oracle fixture that does not exist.
//
// AGENTS.md rule 18 forbids claiming compatibility that was not demonstrated.
// A cited-but-missing tests/oracle/*.json fixture is the cheapest way for that
// to happen silently, so this check makes the evidence chain mechanically
// verifiable instead of a matter of reviewer diligence.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import process from 'node:process';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DOCUMENTS = [
    'docs/compat-matrix.md',
    'docs/api-inventory.md',
    'docs/startup-inventory.md',
    'docs/config-inventory.md',
    'docs/extension-route-coverage.md',
    'docs/SEMANTIC-COMPATIBILITY.md',
    'ARCHITECTURE.md',
    'README.md',
    'README.zh-CN.md',
    'docs/compatibility-matrix-1.19.1.md',
    'docs/goal-scorecard.md',
    'docs/surface-coverage.md',
    'docs/beta2-drop-in.md',
    'docs/beta2/oracle.md',
    'docs/beta2/performance.md',
];

// Keep the literal Git path. Normalizing a citation with ".." first
// could turn a reference outside the oracle into an accepted path.
const listing = execFileSync('git', ['ls-tree', '-r', '-z', 'HEAD', '--', 'tests/oracle'], {
    cwd: repositoryRoot, encoding: 'utf8',
});
const fixtures = new Set(listing.split('\0')
    .filter(entry => /^100(?:644|755) blob /.test(entry))
    .map(entry => entry.slice(entry.indexOf('\t') + 1)));

// A full reference can include a version directory and a Markdown
// fragment. Also recognize standalone historical filenames. Exclude
// JSONL data and match a link only once even when its name is historical.
const FIXTURE_PATTERN = /(?:\btests\/oracle\/([\w./-]+\.json)|(?<![\w./-])(sillytavern-\d+\.\d+\.\d+-[\w.-]+\.json))(?![\w/-])/g;

const problems = [];
let citations = 0;

for (const document of DOCUMENTS) {
    const documentPath = path.join(repositoryRoot, document);
    const contents = readFileSync(documentPath, 'utf8');
    const lines = contents.split(/\r?\n/);
    lines.forEach((line, index) => {
        for (const match of line.matchAll(FIXTURE_PATTERN)) {
            citations += 1;
            const relative = 'tests/oracle/' + (match[1] ?? match[2]);
            if (!fixtures.has(relative)) {
                problems.push(`${document}:${index + 1} cites missing fixture ${relative}`);
            }
        }
    });
}

if (problems.length > 0) {
    console.error('Documentation cites oracle fixtures that are not committed:\n');
    for (const problem of problems) console.error('  ' + problem);
    console.error(`\n${problems.length} dangling fixture citation(s); ${citations} citation(s) checked.`);
    console.error('Either commit the fixture that the probe generates, or remove the compatibility claim.');
    process.exit(1);
}

console.log(`Oracle fixture citations resolve: ${citations} citation(s) across ${DOCUMENTS.length} document(s).`);
