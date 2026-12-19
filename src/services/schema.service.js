const { connectDB } = require('../database/sqlserver');
const {
    getEnabledTablesConfig,
    getTableConfig,
    isTableEnabled,
    isColumnAuthorized
} = require('../config/database-schema');

/**
 * Service responsible for inspecting and retrieving metadata of approved database tables
 * and strictly authorized columns only.
 */
class SchemaService {
    constructor() {
        this.cachedSchema = null;
    }

    /**
     * Clears the in-memory schema cache (useful when access configuration changes or during tests).
     */
    clearCache() {
        this.cachedSchema = null;
    }

    /**
     * Retrieves structured schema metadata (enabled tables, authorized columns, data types,
     * primary keys, descriptions, and safe relationships).
     * Caches schema in memory after first retrieval.
     *
     * @param {boolean} [forceRefresh=false] - Force refresh of cached schema metadata.
     * @returns {Promise<{tables: Array<Object>, relationships: Array<Object>}>}
     */
    async getSchema(forceRefresh = false) {
        if (this.cachedSchema && !forceRefresh) {
            return this.cachedSchema;
        }

        const enabledTables = getEnabledTablesConfig();
        if (enabledTables.length === 0) {
            this.cachedSchema = { tables: [], relationships: [] };
            return this.cachedSchema;
        }

        const enabledNames = enabledTables.map(t => t.name);

        try {
            const pool = await connectDB();

            // Prepare parameterized SQL input parameters using enabled tables only
            const columnsRequest = pool.request();
            enabledNames.forEach((tableName, index) => {
                columnsRequest.input(`table${index}`, tableName);
            });
            const tablePlaceholders = enabledNames.map((_, index) => `@table${index}`).join(', ');

            // 1. Query table columns, types, nullability, and primary key status
            const columnsQuery = `
                SELECT 
                    t.name AS tableName,
                    c.name AS columnName,
                    ty.name AS dataType,
                    c.is_nullable AS isNullable,
                    CASE 
                        WHEN pk.column_id IS NOT NULL THEN 1 
                        ELSE 0 
                    END AS isPrimaryKey
                FROM sys.tables t
                INNER JOIN sys.columns c ON t.object_id = c.object_id
                INNER JOIN sys.types ty ON c.user_type_id = ty.user_type_id
                LEFT JOIN (
                    SELECT ic.object_id, ic.column_id
                    FROM sys.indexes i
                    INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
                    WHERE i.is_primary_key = 1
                ) pk ON c.object_id = pk.object_id AND c.column_id = pk.column_id
                WHERE t.name IN (${tablePlaceholders})
                ORDER BY t.name, c.column_id;
            `;

            const columnsResult = await columnsRequest.query(columnsQuery);

            // 2. Query foreign key relationships between enabled tables
            const fkRequest = pool.request();
            enabledNames.forEach((tableName, index) => {
                fkRequest.input(`table${index}`, tableName);
            });

            const fkQuery = `
                SELECT 
                    tp.name AS fromTable,
                    cp.name AS fromColumn,
                    tr.name AS toTable,
                    cr.name AS toColumn
                FROM sys.foreign_keys fk
                INNER JOIN sys.tables tp ON fk.parent_object_id = tp.object_id
                INNER JOIN sys.tables tr ON fk.referenced_object_id = tr.object_id
                INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
                INNER JOIN sys.columns cp ON fkc.parent_object_id = cp.object_id AND fkc.parent_column_id = cp.column_id
                INNER JOIN sys.columns cr ON fkc.referenced_object_id = cr.object_id AND fkc.referenced_column_id = cr.column_id
                WHERE tp.name IN (${tablePlaceholders})
                  AND tr.name IN (${tablePlaceholders})
                ORDER BY tp.name, cp.name;
            `;

            const fkResult = await fkRequest.query(fkQuery);

            // 3. Filter strictly by enabled tables & authorized columns only
            const tablesMap = new Map();

            for (const tableCfg of enabledTables) {
                tablesMap.set(tableCfg.name, {
                    name: tableCfg.name,
                    description: tableCfg.description || '',
                    columns: []
                });
            }

            for (const row of columnsResult.recordset) {
                if (!isTableEnabled(row.tableName) || !isColumnAuthorized(row.tableName, row.columnName)) {
                    continue;
                }

                const cfg = getTableConfig(row.tableName);
                const colDescription = cfg?.colDescMap?.get(row.columnName.toLowerCase()) || '';

                if (tablesMap.has(row.tableName)) {
                    tablesMap.get(row.tableName).columns.push({
                        name: row.columnName,
                        type: row.dataType,
                        nullable: Boolean(row.isNullable),
                        primaryKey: Boolean(row.isPrimaryKey),
                        description: colDescription
                    });
                }
            }

            // Exclude relationships referencing any disabled table or unauthorized column
            const relationships = fkResult.recordset
                .filter(row =>
                    isTableEnabled(row.fromTable) &&
                    isTableEnabled(row.toTable) &&
                    isColumnAuthorized(row.fromTable, row.fromColumn) &&
                    isColumnAuthorized(row.toTable, row.toColumn)
                )
                .map(row => ({
                    fromTable: row.fromTable,
                    fromColumn: row.fromColumn,
                    toTable: row.toTable,
                    toColumn: row.toColumn
                }));

            this.cachedSchema = {
                tables: Array.from(tablesMap.values()),
                relationships
            };

            return this.cachedSchema;
        } catch (error) {
            console.error('❌ Schema retrieval error:', error.message);
            throw error;
        }
    }
}

module.exports = new SchemaService();
