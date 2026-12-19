require('dotenv').config();

const schemaService = require('./src/services/schema.service');
const { ALLOWED_TABLES } = require('./src/config/database-schema');
const { closeDB } = require('./src/database/sqlserver');

async function testSchemaService() {
    try {
        console.log('====================================================');
        console.log('🧪 TESTING SCHEMA SERVICE (Metadata & Relationships)');
        console.log('====================================================\n');

        const schema = await schemaService.getSchema();

        console.log('📋 Allowed Tables Configured:', ALLOWED_TABLES);
        console.log(`\n📊 Retrieved ${schema.tables.length} Table(s) from Database:\n`);

        for (const table of schema.tables) {
            console.log(`📌 Table: ${table.name} (${table.columns.length} columns)`);
            const pkColumns = table.columns.filter(c => c.primaryKey).map(c => c.name);
            console.log(`   Primary Key(s): ${pkColumns.length > 0 ? pkColumns.join(', ') : 'None'}`);
            
            // Show top 5 columns sample
            const sampleCols = table.columns.slice(0, 5).map(c => `${c.name} (${c.type}${c.primaryKey ? ' PK' : ''})`).join(', ');
            console.log(`   Columns sample: [ ${sampleCols}${table.columns.length > 5 ? ', ...' : ''} ]\n`);
        }

        console.log('🔗 Foreign Key Relationships Discovered:\n');
        if (schema.relationships.length === 0) {
            console.log('   (No foreign keys found between allowed tables)');
        } else {
            for (const rel of schema.relationships) {
                console.log(`   ${rel.fromTable}.${rel.fromColumn} ➔ ${rel.toTable}.${rel.toColumn}`);
            }
        }

        // --- VERIFICATIONS ---
        console.log('\n----------------------------------------------------');
        console.log('🔍 VERIFICATION CHECKS:');
        
        // Check 1: All returned tables must be in ALLOWED_TABLES
        const returnedTableNames = schema.tables.map(t => t.name);
        const unauthorizedTables = returnedTableNames.filter(name => !ALLOWED_TABLES.includes(name));
        
        if (unauthorizedTables.length === 0) {
            console.log('   ✅ Verification Passed: No unauthorized tables returned.');
        } else {
            console.error('   ❌ Verification Failed: Unauthorized tables found:', unauthorizedTables);
        }

        // Check 2: Match table counts
        if (returnedTableNames.length === ALLOWED_TABLES.length) {
            console.log(`   ✅ Verification Passed: All ${ALLOWED_TABLES.length} allowed tables present.`);
        } else {
            console.warn(`   ⚠️ Warning: Expected ${ALLOWED_TABLES.length} tables, but got ${returnedTableNames.length}.`);
        }

        console.log('====================================================\n');

    } catch (error) {
        console.error('❌ Test failed with error:');
        console.error(error.message);
    } finally {
        await closeDB();
    }
}

testSchemaService();
