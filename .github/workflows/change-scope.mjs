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
    } else if (path.startsWith('backend/')) {
      selected.add('backend');
      // Frontend tests import this projection directly; HTTP contracts also affect callers.
      if (/^backend\/(?:package|src\/(?:app\.js|runtime\.js|routes\/|controllers\/|validators\/|middlewares\/|services\/complaints\/))/.test(path)) {
        selected.add('frontend');
      }
    } else if (!/^(?:README\.md|CONTRIBUTING\.md|doc\/.+\.md)$/.test(path)) {
      return groups;
    }
  }
  return groups.filter(group => selected.has(group));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_NAME: eventName, GITHUB_BASE_REF: baseBranch, GITHUB_OUTPUT: output } = process.env;
  const [base, head] = process.argv.slice(2);
  let paths = [];
  if (eventName === 'pull_request' && baseBranch === 'develop') {
    if (![base, head].every(sha => /^[a-f0-9]{40}$/.test(sha ?? ''))) {
      throw new Error('Expected base and head commit SHAs from the pull request');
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
