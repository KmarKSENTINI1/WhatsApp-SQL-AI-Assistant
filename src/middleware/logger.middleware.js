const crypto = require('crypto');

const SENSITIVE_QUERY_KEYS = new Set([
  'hub.verify_token',
  'verify_token',
  'token',
  'access_token',
  'app_secret',
  'secret',
  'password',
  'api_key',
  'key'
]);

/**
 * Operational request logger middleware.
 * Assigns a requestId and logs timing/status without exposing raw bodies, message text,
 * phone numbers, tokens, or secrets.
 */
module.exports = (req, res, next) => {
  const startTime = Date.now();
  const requestId = crypto.randomBytes(6).toString('hex');
  req.requestId = requestId;

  const timestamp = new Date().toISOString();
  const safePath = req.path || '/';
  console.log(`[${timestamp}] [reqId=${requestId}] ${req.method} ${safePath}`);

  if (req.query && Object.keys(req.query).length > 0) {
    const sanitizedQuery = {};
    for (const [k, v] of Object.entries(req.query)) {
      sanitizedQuery[k] = SENSITIVE_QUERY_KEYS.has(k.toLowerCase()) ? '***' : v;
    }
    console.log(`  [reqId=${requestId}] Query:`, JSON.stringify(sanitizedQuery));
  }

  res.on('finish', () => {
    const durationMs = Date.now() - startTime;
    console.log(`[reqId=${requestId}] ${req.method} ${safePath} -> ${res.statusCode} (${durationMs}ms)`);
  });

  next();
};
