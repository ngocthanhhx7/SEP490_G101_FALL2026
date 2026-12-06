import assert from 'node:assert/strict';
import test from 'node:test';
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
