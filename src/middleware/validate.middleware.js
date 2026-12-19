// Simple In-Memory Rate Limiter
const ipRequestCounts = new Map();
const WINDOW_MS = 60 * 1000; // 1 minute window
const MAX_LIMIT = 60; // Max 60 requests per minute per IP

/**
 * Rate limiting middleware to prevent API abuse.
 */
exports.rateLimiter = (req, res, next) => {
  const ip = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  const now = Date.now();

  let clientRequests = ipRequestCounts.get(ip);

  if (!clientRequests) {
    clientRequests = [];
  }

  // Filter out requests older than the time window
  clientRequests = clientRequests.filter(timestamp => now - timestamp < WINDOW_MS);

  if (clientRequests.length >= MAX_LIMIT) {
    const error = new Error('Too many requests. Please try again later.');
    error.status = 429;
    return next(error);
  }

  // Record current request timestamp
  clientRequests.push(now);
  ipRequestCounts.set(ip, clientRequests);

  // Set standard rate limiting headers
  res.setHeader('X-RateLimit-Limit', MAX_LIMIT);
  res.setHeader('X-RateLimit-Remaining', MAX_LIMIT - clientRequests.length);

  next();
};

/**
 * Request validation middleware helper.
 * Example of body validation function.
 */
exports.validateBody = (schemaValidator) => {
  return (req, res, next) => {
    // Schema validator function mock/implementation
    if (req.method === 'POST' && (!req.body || Object.keys(req.body).length === 0)) {
      const error = new Error('Bad Request: Request body cannot be empty.');
      error.status = 400;
      return next(error);
    }
    next();
  };
};