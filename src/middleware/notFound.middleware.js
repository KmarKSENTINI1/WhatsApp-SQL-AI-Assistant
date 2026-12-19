/**
 * Middleware capturing 404 (Not Found) errors
 * and passing them to the global error handler.
 */
module.exports = (req, res, next) => {
  const safePath = req.path || '/';
  const error = new Error(`Resource not found: ${req.method} ${safePath}`);
  error.status = 404;
  next(error);
};
