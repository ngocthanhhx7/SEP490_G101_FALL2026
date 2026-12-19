import { captureSnapshot, replay } from '../../src/services/sitter-matching/m2-replay.js';
import { createDay } from './fixture.js';

const { requests, candidates, matrix, points, weights, localDate, skills, region, demandVersion, asOf } = createDay();
const repository = { ranking: async () => ({ policy: { version: 'synthetic-v1', weights } }) };
const snapshot = await captureSnapshot(repository, {
  request: requests[0], candidates, localDate, skills, region, demandVersion, asOf,
  points, minutes: points.map(a => points.map(b => matrix(a, b)))
});
const enabled = process.argv.includes('--shadow');
console.log(JSON.stringify(await replay(snapshot, { enabled }), null, 2));
