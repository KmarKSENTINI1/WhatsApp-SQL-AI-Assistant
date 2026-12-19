require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');

// Import routes
const webhookRoutes = require('./routes/webhook.routes');
const healthRoutes = require('./routes/health.routes');

// Import custom middlewares
const loggerMiddleware = require('./middleware/logger.middleware');
const notFoundMiddleware = require('./middleware/notFound.middleware');
const errorMiddleware = require('./middleware/error.middleware');
const { rateLimiter } = require('./middleware/validate.middleware');

const app = express();

// --- Configuration des Middlewares Globaux ---
app.use(cors()); // CORS support
app.use(express.json({
  limit: '1mb',
  verify: (req, res, buf) => {
    // Preserve exact raw HTTP request bytes for Meta X-Hub-Signature-256 HMAC verification
    req.rawBody = Buffer.from(buf);
  }
}));
app.use(express.urlencoded({ extended: true })); // Parses application/x-www-form-urlencoded

morgan.token('safe-path', (req) => req.path);
app.use(morgan(':method :safe-path :status :response-time ms - :res[content-length]')); // Safe HTTP logging (no query tokens)
app.use(loggerMiddleware); // Structured operational logger (no body or sensitive data)
app.use(rateLimiter); // Protect API from flooding/spam

// --- Route Mountpoints ---
app.use('/webhook', webhookRoutes);
app.use('/health', healthRoutes);

// Root route test check
app.get('/', (req, res) => {
  res.status(200).json({
    status: 'OK',
    message: 'Chat2SQL Backend is running',
    version: '1.0.0'
  });
});

// --- 404 Handler Middleware ---
app.use(notFoundMiddleware);

// --- Global Error Handler Middleware ---
app.use(errorMiddleware);

module.exports = app;
