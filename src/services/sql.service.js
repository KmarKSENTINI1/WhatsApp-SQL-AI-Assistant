const sqlServer = require('../database/sqlserver');
const sqlValidator = require('../utils/sql-validator');
const { classifySQLForLog } = require('../utils/log-sanitizer');

/**
 * Service responsible for executing validated read-only SQL queries on Microsoft SQL Server
 * with bounded execution timeouts, maximum row limits, and sanitized error handling.
 */
class SQLService {
    constructor() {
        this.DEFAULT_QUERY_TIMEOUT_MS = parseInt(process.env.DB_QUERY_TIMEOUT_MS, 10) || 15000;
        this.DEFAULT_MAX_ROWS = parseInt(process.env.DB_MAX_ROWS, 10) || 1000;
    }

    /**
     * Executes a read-only SQL query string and returns a bounded result recordset.
     * Validates the query strictly BEFORE contacting SQL Server.
     *
     * @param {string} query - The raw SQL query string to execute.
     * @param {Object} [options={}] - Execution protection options.
     * @param {number} [options.timeoutMs] - Per-query execution timeout in milliseconds.
     * @param {number} [options.maxRows] - Maximum number of rows returned.
     * @returns {Promise<Array<Object>>} Array of record objects returned by the query.
     */
    async executeQuery(query, options = {}) {
        return this._executeInternal(query, null, options);
    }

    /**
     * Executes a validated, parameterized read-only SQL query with bound inputs.
     *
     * @param {string} query - Parameterized SQL SELECT query.
     * @param {Object} [params={}] - Named parameters to bind via request.input().
     * @param {Object} [options={}] - Execution protection options.
     * @returns {Promise<Array<Object>>}
     */
    async executeParameterizedQuery(query, params = {}, options = {}) {
        return this._executeInternal(query, params, options);
    }

    async _executeInternal(query, params, options = {}) {
        // 1. Validate query BEFORE connecting to database or executing query
        sqlValidator.validate(query);

        const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs > 0
            ? options.timeoutMs
            : this.DEFAULT_QUERY_TIMEOUT_MS;
        const maxRows = Number.isInteger(options.maxRows) && options.maxRows > 0
            ? options.maxRows
            : this.DEFAULT_MAX_ROWS;

        let timer = null;
        let request = null;
        const startTime = Date.now();
        const sqlMeta = classifySQLForLog(query);

        try {
            console.log(`[SQL Service] Query execution started (category=${sqlMeta.category}, timeout=${timeoutMs}ms, maxRows=${maxRows})`);

            // 2. Obtain connection pool
            const pool = await sqlServer.connectDB();

            // 3. Prepare request and optional parameters
            request = pool.request();
            request.timeout = timeoutMs;

            if (params && typeof params === 'object') {
                for (const [key, value] of Object.entries(params)) {
                    request.input(key, value);
                }
            }

            // 4. Execute with explicit timeout & request cancellation
            const queryPromise = request.query(query);
            // Prevent unhandled rejection if timeout triggers before underlying driver settles
            queryPromise.catch(() => {});

            const timeoutPromise = new Promise((_, reject) => {
                timer = setTimeout(() => {
                    if (request && typeof request.cancel === 'function') {
                        try {
                            request.cancel();
                        } catch (_) {
                            // Ignore cancel errors on closing request
                        }
                    }
                    const timeoutErr = new Error('Database query timed out.');
                    timeoutErr.isQueryTimeout = true;
                    reject(timeoutErr);
                }, timeoutMs);
            });

            const result = await Promise.race([queryPromise, timeoutPromise]);

            // 5. Enforce maximum returned rows limit
            const rawRows = Array.isArray(result?.recordset) ? result.recordset : [];
            const boundedRows = rawRows.length > maxRows ? rawRows.slice(0, maxRows) : rawRows;

            if (rawRows.length > maxRows) {
                console.warn(`⚠️ [SQL Service] Result set capped at ${maxRows} rows (received ${rawRows.length}).`);
            }

            const durationMs = Date.now() - startTime;
            console.log(`[SQL Service] Query execution completed | category=${sqlMeta.category} | rows=${boundedRows.length} | durationMs=${durationMs}`);
            return boundedRows;
        } catch (error) {
            const durationMs = Date.now() - startTime;
            const isTimeout = Boolean(error?.isQueryTimeout) ||
                error?.code === 'ETIMEOUT' ||
                /timeout/i.test(error?.message || '');

            if (isTimeout) {
                console.error(`❌ [SQL Service] Query execution timeout (category=${sqlMeta.category}, timeout=${timeoutMs}ms, durationMs=${durationMs})`);
                throw new Error('Database query timed out.');
            }

            console.error(`❌ [SQL Service] Database execution failure (category=${sqlMeta.category}, code=${error?.code || 'SQL_ERROR'}, durationMs=${durationMs})`);
            throw new Error('Database query execution failed.');
        } finally {
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
        }
    }
}

module.exports = new SQLService();
