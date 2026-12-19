const crypto = require('crypto');

/**
 * Authentication middleware.
 * Verifies that requests to internal/admin APIs contain a valid API Key in headers.
 */
module.exports = (req, res, next) => {
  const apiKey = req.headers['x-api-key'];
  const expectedApiKey = process.env.ADMIN_API_KEY;

  if (!expectedApiKey || typeof expectedApiKey !== 'string' || expectedApiKey.trim().length === 0) {
    const error = new Error('Authentication service is not configured.');
    error.status = 500;
    return next(error);
  }

  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    const error = new Error('Unauthorized: Invalid or missing API Key.');
    error.status = 401;
    return next(error);
  }

  const expectedBuf = Buffer.from(expectedApiKey, 'utf8');
  const providedBuf = Buffer.from(apiKey, 'utf8');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    const error = new Error('Unauthorized: Invalid or missing API Key.');
    error.status = 401;
    return next(error);
  }

  next();
};