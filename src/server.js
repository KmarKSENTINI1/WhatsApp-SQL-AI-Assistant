// Load environment variables as early as possible
require('dotenv').config();

console.log('ACCESS_TOKEN:', process.env.ACCESS_TOKEN ? 'OK' : 'MISSING');
console.log('PHONE_NUMBER_ID:', process.env.PHONE_NUMBER_ID ? 'OK' : 'MISSING');
console.log('WABA_ID:', process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ? 'OK' : 'MISSING');

const app = require('./app');

// Determine port from environment or fallback to 3000
const PORT = process.env.PORT || 3000;

// Start listening for connections
const server = app.listen(PORT, () => {
  console.log(`==================================================`);
  console.log(`🚀 Chat2SQL Server is running on port ${PORT}`);
  console.log(`   Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`   Health Check: http://localhost:${PORT}/health`);
  console.log(`==================================================`);
});

// Handle graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM signal received: closing HTTP server');
  server.close(() => {
    console.log('HTTP server closed');
  });
});
