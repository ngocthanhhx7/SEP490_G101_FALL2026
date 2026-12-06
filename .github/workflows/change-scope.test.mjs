import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectChecks } from './change-scope.mjs';

const all = ['backend', 'frontend', 'python'];
const application = ['backend', 'frontend'];
const developCases = [
  ['frontend', ['frontend/src/pages/Home.jsx'], ['frontend']],
  ['backend test', ['backend/tests/unit/auth.test.js'], ['backend']],
  ['Python', ['backend/tests/python/test_matching.py'], ['python']],
  ['documentation', ['README.md', 'backend/README.md', 'doc/api/http-errors.md'], []],
  ['runtime API response', ['backend/src/services/public-purchase-policy.service.js'], application],
  ['mirrored request limits', ['backend/src/constants/goods-receipt-fields.js'], application],
  ['direct frontend import', ['backend/src/services/complaints/complaint-projection.js'], application],
  ['mixed packages', ['frontend/src/pages/Home.jsx', 'backend/tests/python/test_matching.py'], ['frontend', 'python']],
  ['shared deployment', ['backend/scripts/deployment/activate-release.py'], all],
  ['workflow', ['.github/workflows/quality.yml'], all],
  ['unknown path', ['backend/scripts/new-tool.js'], all],
  ['empty diff', [], all],
];

for (const [name, paths, expected] of developCases) {
  test(`selects CI groups for a develop PR with ${name}`, () => {
    assert.deepEqual(selectChecks('pull_request', 'develop', paths), expected);
  });
}

test('runs all groups for main PRs and protected branch pushes', () => {
  assert.deepEqual(selectChecks('pull_request', 'main', ['doc/api/http-errors.md']), all);
  assert.deepEqual(selectChecks('push', 'develop', []), all);
  assert.deepEqual(selectChecks('push', 'main', []), all);
});

test('classifies against the checked-out base when the PR event base is stale', () => {
  using repository = mkdtempDisposableSync(join(tmpdir(), 'pwc-ci-scope-'));
  const cwd = repository.path;
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const backendPath = join(cwd, 'backend', 'src', 'limits.js');
  git('init', '-q', '--initial-branch=develop');
  git('config', 'user.name', 'CI Fixture');
  git('config', 'user.email', 'ci-fixture@example.invalid');
  git('config', 'core.autocrlf', 'false');
  mkdirSync(join(cwd, 'backend', 'src'), { recursive: true });
  writeFileSync(backendPath, 'export const limit = 1;\n');
  git('add', '.');
  git('commit', '-qm', 'old event base');
  const staleBase = git('rev-parse', 'HEAD');

  writeFileSync(backendPath, 'export const limit = 2;\n');
  git('commit', '-qam', 'advance develop');
  git('switch', '-qc', 'feature');
  writeFileSync(backendPath, 'export const limit = 1;\n');
  writeFileSync(join(cwd, 'README.md'), 'Update documentation.\n');
  git('add', '.');
  git('commit', '-qm', 'restore previous limit');
  const head = git('rev-parse', 'HEAD');
  git('switch', '-q', 'develop');
  git('merge', '-q', '--no-ff', '-m', 'merge feature', 'feature');

  assert.equal(git('diff', '--name-only', staleBase + '...' + head), 'README.md');
  const output = join(cwd, 'scope-output.txt');
  const selector = fileURLToPath(new URL('./change-scope.mjs', import.meta.url));
  const env = {
    ...process.env,
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_BASE_REF: 'develop',
    GITHUB_OUTPUT: output,
  };
  execFileSync(process.execPath, [selector, head], { cwd, env });
  assert.equal(readFileSync(output, 'utf8'), 'backend=true\nfrontend=true\npython=false\n');

  const mismatch = spawnSync(process.execPath, [selector, staleBase], { cwd, env, encoding: 'utf8' });
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /match the event head/);
});
