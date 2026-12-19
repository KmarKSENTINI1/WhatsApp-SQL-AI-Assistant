const sql = require('mssql');

// SQL Server Connection Configuration
const dbConfig = {
  server: process.env.DB_SERVER || 'localhost',
  port: parseInt(process.env.DB_PORT, 10) || 1433,
  database: process.env.DB_DATABASE,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  options: {
    encrypt: true, // Use encryption (required for Azure SQL, recommended elsewhere)
    trustServerCertificate: true // Trust local self-signed certificates
  },
  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 30000
  }
};

console.log(`🔌 Initializing database pool connection to ${dbConfig.server}:${dbConfig.port}...`);

// Create connection pool promise
const poolPromise = new sql.ConnectionPool(dbConfig)
  .connect()
  .then(pool => {
    console.log('✅ Connected to SQL Server database pool successfully.');
    return pool;
  })
  .catch(err => {
    console.error('❌ Database Connection Pool failed to initialize:', err.message);
    // Don't crash immediately but bubble up the error
    throw err;
  });

module.exports = {
  sql,
  poolPromise
};