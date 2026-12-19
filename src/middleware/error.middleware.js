const { sanitizeLogMessage } = require('../utils/log-sanitizer');

/**
 * Global Express error handling middleware.
 * Never returns internal stack traces or sensitive details to callers.
 */
module.exports = (err, req, res, next) => {
  const reqId = req?.requestId || 'n/a';

  if (err && err.type === 'entity.parse.failed') {
    console.warn(`⚠️ [HTTP Error] Malformed JSON payload (reqId=${reqId})`);
    return res.status(400).json({
      status: 'error',
      message: 'Malformed JSON payload.'
    });
  }

  const statusCode = err?.status && Number.isInteger(err.status) ? err.status : 500;
  const safeMessage = statusCode < 500 && err?.message
    ? err.message
    : 'Internal Server Error';

  console.error(`❌ [HTTP Error] status=${statusCode} reqId=${reqId} message=${sanitizeLogMessage(err?.message)}`);

  return res.status(statusCode).json({
    status: 'error',
    message: safeMessage
  });
};
