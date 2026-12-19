const sql = require('mssql');

const config = {
    server: process.env.DB_SERVER || 'localhost',
    port: parseInt(process.env.DB_PORT, 10) || 49216,
    database: process.env.DB_DATABASE || 'Chat2SQL_Data',
    user: process.env.DB_USER || '',
    password: process.env.DB_PASSWORD,

    options: {
        encrypt: false,
        trustServerCertificate: true
    },

    pool: {
        max: 10,
        min: 0,
        idleTimeoutMillis: 30000
    },

    requestTimeout: parseInt(process.env.DB_REQUEST_TIMEOUT_MS, 10) || 15000
};

let pool;

async function connectDB() {
    try {
        if (
            !config.user ||
            config.user.trim().length === 0 ||
            config.user.trim().toLowerCase() === 'sa' ||
            !config.password ||
            typeof config.password !== 'string' ||
            config.password.trim().length === 0
        ) {
            throw new Error('Insecure or missing DB_USER/DB_PASSWORD configuration.');
        }

        if (pool && pool.connected) {
            return pool;
        }

        if (pool) {
            try {
                await pool.close();
            } catch (_) {
                // Ignore close errors on dead pool
            }
            pool = null;
        }

        pool = await sql.connect(config);

        console.log(`✅ Connexion SQL Server réussie (Base : ${config.database})`);

        return pool;
    } catch (error) {
        console.error('❌ Erreur de connexion SQL Server (détails masqués pour sécurité).');
        throw new Error('Database connection unavailable.');
    }
}

async function closeDB() {
    if (pool) {
        try {
            await pool.close();
        } catch (_) {}
        pool = null;
        console.log('🔌 Connexion SQL Server fermée.');
    }
}

module.exports = {
    sql,
    connectDB,
    closeDB
};