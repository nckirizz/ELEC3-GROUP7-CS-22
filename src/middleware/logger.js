// Custom request logger: prints method, path, status and time taken.
// res.on('finish', callback) is an event listener: Node calls our callback
// after the response has been sent, so logging never delays the reply.

export function requestLogger(req, res, next) {
  if (process.env.NODE_ENV === 'test') return next();
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const who = req.user ? `${req.user.role}#${req.user.id}` : 'visitor';
    console.log(`${new Date().toISOString()} ${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(1)}ms ${who}`);
  });
  return next();
}
