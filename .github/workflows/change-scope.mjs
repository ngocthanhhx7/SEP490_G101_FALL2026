import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const groups = ['backend', 'frontend', 'python'];

export function selectChecks(eventName, baseBranch, paths) {
  if (eventName !== 'pull_request' || baseBranch !== 'develop' || !paths.length) {
    return groups;
  }

  const selected = new Set();
  for (const path of paths) {
    if (path.startsWith('frontend/')) {
      selected.add('frontend');
    } else if (path.startsWith('backend/scripts/deployment/')) {
      return groups;
    } else if (/^backend\/(?:tests\/(?:python|deployment)\/|.*\.py$)/.test(path)) {
      selected.add('python');
    } else if (/^backend\/(?:tests\/|(?:eslint|jest)\.config\.js$)/.test(path)) {
      selected.add('backend');
    } else if (/^backend\/(?:src\/|package(?:-lock)?\.json$)/.test(path)) {
      // Runtime code can change response shapes, errors or limits used by the frontend.
      selected.add('backend');
      selected.add('frontend');
    } else if (!/^(?:README\.md|CONTRIBUTING\.md|backend\/README\.md|doc\/.+\.md)$/.test(path)) {
      return groups;
    }
  }
  return groups.filter(group => selected.has(group));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_NAME: eventName, GITHUB_BASE_REF: baseBranch, GITHUB_OUTPUT: output } = process.env;
  const [head] = process.argv.slice(2);
  let paths = [];
  if (eventName === 'pull_request' && baseBranch === 'develop') {
    if (!/^[a-f0-9]{40}$/.test(head ?? '')) {
      throw new Error('Expected the head commit SHA from the pull request');
    }
    // The event base SHA can lag behind the merge commit checked out by Actions.
    const parents = execFileSync('git', ['show', '-s', '--format=%P', 'HEAD'], {
      encoding: 'utf8'
    }).trim().split(' ');
    const [base, mergeHead] = parents;
    if (parents.length !== 2 || mergeHead !== head) {
      throw new Error('Expected the checked-out pull request merge commit to match the event head');
    }
    // Disabling rename detection includes both sides of moves across packages.
    const range = base + '...' + head;
    execFileSync('git', ['diff', '--check', range], { stdio: 'inherit' });
    paths = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', range], {
      encoding: 'utf8'
    }).split('\0').filter(Boolean);
  }
  const selected = selectChecks(eventName, baseBranch, paths);
  appendFileSync(output, groups.map(group => group + '=' + selected.includes(group)).join('\n') + '\n');
}
