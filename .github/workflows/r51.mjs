import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import assert from 'node:assert/strict';

const report = readFileSync('doc/testing/r51-thanh-round-3.txt', 'utf8');
const rows = report.trim().split('\n').filter(line => line.includes(' | Passed | ')).map(line => {
  const [id, , , , location, hash] = line.split(' | ');
  const [file, number] = location.split(':');
  assert.match(file, /^(backend|frontend)\/tests\/unit\/[\w./-]+\.test\.jsx?$/);
  assert(!file.includes('..'));
  return { id, file, number: Number(number), hash };
});
assert.equal(rows.length, 460);
const results = new Map();
const temp = mkdtempSync(join(tmpdir(), 'r51-'));
try {
  for (const pkg of ['backend', 'frontend']) {
    const paths = [...new Set(rows.map(row => row.file).filter(f => f.startsWith(pkg + '/')))];
    const output = join(temp, pkg + '.json');
    const backend = pkg === 'backend';
    execFileSync(process.execPath, [
      ...(backend ? ['--experimental-vm-modules'] : []),
      'node_modules/jest/bin/jest.js', '--runInBand', '--testLocationInResults',
      '--json', '--outputFile', output, ...(backend ? ['--selectProjects', 'unit'] : []),
      '--runTestsByPath', ...paths.map(file => file.slice(pkg.length + 1))
    ], { cwd: pkg, stdio: 'inherit', shell: false });
    const run = JSON.parse(readFileSync(output, 'utf8'));
    assert.equal(run.success, true);
    assert.equal(run.numPassedTests, run.numTotalTests);
    for (const suite of run.testResults) {
      const file = relative(process.cwd(), suite.name).split(sep).join('/');
      for (const test of suite.assertionResults) {
        const hash = createHash('sha256').update(test.fullName).digest('hex').slice(0, 16);
        const key = file + ':' + test.location.line + ':' + hash;
        if (!results.has(key)) results.set(key, []);
        results.get(key).push(test);
      }
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const cases = new Map();
const used = new Set();
for (const { id, file, number, hash } of rows) {
  const key = file + ':' + number + ':' + hash;
  const matches = results.get(key);
  assert.equal(matches?.length, 1, 'Missing or ambiguous Jest result for ' + id + ' at ' + key);
  const [test] = matches;
  assert.equal(test.status, 'passed', id);
  used.add(key);
  if (!cases.has(id)) cases.set(id, []);
  cases.get(id).push(test.duration);
  console.log(id, test.status, test.duration + ' ms', key);
}
assert.equal(cases.size, 406);
assert.equal(used.size, 392);
const summary = 'Round 3: ' + cases.size + ' cases passed (' + used.size + ' distinct Jest tests)';
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = ['## ' + summary, '', 'Revision: ' + process.env.GITHUB_SHA, '',
    '| Case ID | Result | Jest duration per assertion group (ms) |', '|---|---|---|'];
  for (const [id, times] of cases) lines.push('| ' + id + ' | Passed | ' + times.join(', ') + ' |');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}
