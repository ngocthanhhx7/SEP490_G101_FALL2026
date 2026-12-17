// From backend/ after npm ci:
// npm install --prefix tests/perf --no-save --package-lock=false --ignore-scripts autocannon@8.0.0
// node tests/perf/run-load.js --users 500 --duration 300
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import autocannon from 'autocannon';

const { values } = parseArgs({ options: { users: { type: 'string' }, duration: { type: 'string' } } });
const users = Number(values.users), duration = Number(values.duration);
for (const n of [users, duration]) assert(Number.isSafeInteger(n) && n > 0, 'Provide positive --users and --duration');
const cpus = os.cpus();
const machine = { cpu: cpus[0].model.trim(), logicalCPUs: cpus.length, ramBytes: os.totalmem(),
  node: process.version, os: os.version(), arch: os.arch() };
const mix = { services: 30, detail: 25, products: 30, bookings: 15 };
const outcomes = {};
const latencies = [];
let authenticated = 0;
function record(api, code) {
  const counts = outcomes[api] ??= {};
  counts[code] = (counts[code] ?? 0) + 1;
}

function workload({ logins, serviceIds }) {
  return client => {
    const login = logins.shift();
    let cookie, api;
    client.setRequests([{
      setupRequest(req) {
        if (!api) {
          api = 'POST /api/v1/sessions';
          return { ...req, method: 'POST', path: '/api/v1/sessions',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(login) };
        }
        const draw = Math.random() * 100;
        let path;
        if (draw < mix.services) path = '/api/v1/services';
        else if (draw < mix.services + mix.detail) {
          path = '/api/v1/services?workflowFor=' + serviceIds[Math.floor(Math.random() * serviceIds.length)];
        } else if (draw < 100 - mix.bookings || !cookie) path = '/api/v1/products';
        else path = '/api/v1/bookings';
        api = 'GET ' + path.replace(/workflowFor=.*/, 'workflowFor=<id>');
        return { ...req, method: 'GET', path, headers: cookie ? { Cookie: cookie } : {} };
      },
      onResponse(status, _body, _context, headers) {
        record(api, status);
        if (api === 'POST /api/v1/sessions' && status === 200) {
          const value = headers['Set-Cookie'] ?? headers['set-cookie'];
          if (value?.startsWith('pwc_session=')) {
            cookie = value.split(';')[0];
            authenticated++;
          }
        }
      }
    }]);
    client.on('response', (_status, _bytes, ms) => latencies.push(ms));
    client.on('timeout', () => record(api, 'TIMEOUT'));
    client.on('connError', error => record(api, error.code ?? 'CONNECTION_ERROR'));
  };
}

async function snapshot(url) {
  const res = await globalThis.fetch(url + '/internal/perf-metrics', { redirect: 'error', headers: { Connection: 'close' } });
  assert.equal(res.status, 200);
  return res.json();
}

// Truncate only the two fixed-width fields. Preserve raw bytes and ratios below.
function twoDecimals(n) {
  return (Math.trunc(n * 100) / 100).toFixed(2);
}

async function run(fixture) {
  const { port, products, serviceIds, mongoVersion } = fixture;
  const url = 'http://127.0.0.1:' + port;
  const start = await snapshot(url);
  assert.equal(start.totalRequests, 0);
  console.log('Starting', users, 'users for', duration, 'seconds at', new Date().toISOString());
  const load = autocannon({ url, connections: users, duration, pipelining: 1, timeout: 35,
    setupClient: workload(fixture) });
  let seconds = 0;
  load.on('tick', () => {
    if (++seconds % 60 === 0) console.log(seconds, 'ticks, responses:', latencies.length, 'authenticated:', authenticated);
  });
  const result = await load;
  // Autocannon destroys outstanding sockets at the deadline. Let close events settle.
  let end = await snapshot(url);
  for (let i = 0; i < 100 && (end.inFlight || end.activeConnections); i++) {
    await delay(50);
    end = await snapshot(url);
  }
  // Autocannon 8 omits p95 in its summary. Use nearest rank on its response events
  // for all three percentiles, preserving the original sub-millisecond precision.
  latencies.sort((a, b) => a - b);
  const percentile = p => latencies[Math.ceil(latencies.length * p / 100) - 1] ?? null;
  const latencyMs = { p50: percentile(50), p95: percentile(95), p99: percentile(99) };
  const elapsedMs = new Date(result.finish) - new Date(result.start);
  const requestsPerSecond = end.totalRequests * 1000 / elapsedMs;
  const errorPercent = 100 * end.totalErrors / end.totalRequests;
  const errors = Object.entries(outcomes).flatMap(([api, codes]) => Object.entries(codes)
    .filter(([code]) => !(Number(code) < 400)).map(([code, count]) => ({ api, code, count })))
    .sort((a, b) => b.count - a.count);
  const raw = { machine, users, duration, mongoVersion, database: 'pwc_perf_test',
    services: serviceIds.length, products, bookingsPerCustomer: 1, authenticated,
    login: 'one POST /api/v1/sessions per user, OTP challenges prepared in memory before load',
    getWeightsPercent: mix, ipLimitPerSecond: 10000, serverTimeoutSeconds: 30, clientTimeoutSeconds: 35,
    start, end, elapsedMs, requestsPerSecond, errorPercent, latencyMs, outcomes, errors, autocannon: result };
  const lines = [
    'SERVER METRICS AT END:',
    '├─ Total Requests:      ' + end.totalRequests,
    '├─ Total Errors:        ' + end.totalErrors,
    '├─ Overall Error Rate:  ' + twoDecimals(errorPercent) + '%',
    '├─ Requests/sec:        ' + requestsPerSecond,
    '├─ Active Connections:  ' + end.activeConnections,
    '├─ Heap Used:           ' + twoDecimals(end.heapUsed / 1048576) + ' MB',
    '└─ Heap Total:          ' + twoDecimals(end.heapTotal / 1048576) + ' MB',
    ...Object.entries(latencyMs).map(([key, value]) => key + ' latency: ' + (value === null ? 'N/A' : value + ' ms')),
    'Completed (autocannon): ' + result.requests.total,
    'Cancelled before response (server): ' + end.cancelled,
    'Authenticated: ' + authenticated + '/' + users,
    ...errors.map(({ api, code, count }) => api + ' ' + code + ' x ' + count)
  ];
  const directory = join(import.meta.dirname, 'results');
  await mkdir(directory, { recursive: true });
  const file = join(directory, users + '-users-' + new Date(result.start).toISOString().replace(/[:.]/g, '-') + '.txt');
  await writeFile(file, lines.join('\n') + '\n\n' + JSON.stringify(raw, null, 2) + '\n', { flag: 'wx' });
  console.log(lines.join('\n'), '\n', file);
  assert.equal(latencies.length, result.requests.total);
  assert.equal(authenticated, users, 'Incomplete customer login coverage. Check outcomes in raw results.');
}

const child = fork(join(import.meta.dirname, 'local-server.js'), [String(users)], {
  env: { ...process.env, NODE_ENV: 'test', PERF_METRICS: 'true' }, windowsHide: true
});
const exit = once(child, 'exit');
try {
  const [fixture] = await Promise.race([once(child, 'message'), exit.then(() => { throw Error('Test server exited'); })]);
  await run(fixture);
} finally {
  if (child.connected) child.disconnect();
  const [code] = await exit;
  if (code !== 0) process.exitCode = 1;
}
