// One counter set per app. The probe itself is excluded from the workload.
export function mountPerfMetrics(app) {
  let totalRequests = 0;
  let totalErrors = 0;
  let inFlight = 0;
  let cancelled = 0;
  let timeouts = 0;
  const statuses = {};

  app.get('/internal/perf-metrics', (req, res, next) => {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return next();
    req.socket.server.getConnections((error, count) => {
      if (error) return next(error);
      const { heapUsed, heapTotal } = process.memoryUsage();
      res.set('Cache-Control', 'no-store').json({
        totalRequests, totalErrors, timeouts, cancelled, inFlight, statuses,
        activeConnections: count - 1, heapUsed, heapTotal
      });
    });
  });

  app.use((req, res, next) => {
    totalRequests++;
    inFlight++;
    const socket = req.socket;
    // A timeout can also trigger close or finish. Count only the first outcome.
    function complete(outcome) {
      socket.off('timeout', timeout);
      res.off('finish', finish);
      res.off('close', close);
      inFlight--;
      if (outcome === 'cancelled') cancelled++;
      if (outcome === 'timeout' || outcome === 408 || outcome === 504) timeouts++;
      if (outcome === 'timeout' || outcome === 408 || outcome >= 500) totalErrors++;
      if (typeof outcome === 'number') statuses[outcome] = (statuses[outcome] ?? 0) + 1;
    }
    function finish() { complete(res.statusCode); }
    function close() { complete('cancelled'); }
    function timeout() { complete('timeout'); }
    socket.once('timeout', timeout);
    res.once('finish', finish);
    res.once('close', close);
    next();
  });
}
