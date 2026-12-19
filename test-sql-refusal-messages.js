const assert = require('assert');

const SQL_REFUSAL_MESSAGES = require('./src/utils/sql-refusal-messages');
const sqlIntentDetector = require('./src/utils/sql-intent-detector');
const sqlValidator = require('./src/utils/sql-validator');
const llmService = require('./src/services/llm.service');
const schemaService = require('./src/services/schema.service');
const sqlService = require('./src/services/sql.service');
const whatsappService = require('./src/services/whatsapp.service');
const chat2sqlService = require('./src/services/chat2sql.service');

async function runRefusalTests() {
    console.log('================================================================');
    console.log('🧪 RUNNING SQL REFUSAL MESSAGES & INTENT DETECTION TESTS');
    console.log('================================================================\n');

    let passed = 0;
    let failed = 0;

    async function test(name, fn) {
        try {
            await fn();
            console.log(`✅ PASS: ${name}`);
            passed++;
        } catch (err) {
            console.error(`❌ FAIL: ${name}\n   ${err.stack || err.message}`);
            failed++;
        }
    }

    // 1. Verify all 18 centralized refusal messages exist and are non-empty French strings
    await test('Centralized SQL_REFUSAL_MESSAGES defines all 18 categories', async () => {
        const expectedKeys = [
            'DELETE', 'UPDATE', 'INSERT', 'MERGE',
            'DROP', 'TRUNCATE', 'ALTER', 'CREATE',
            'EXECUTE', 'PERMISSIONS', 'BACKUP_RESTORE', 'DBCC',
            'UNAUTHORIZED_TABLE', 'SYSTEM_TABLE', 'CROSS_DATABASE',
            'MULTIPLE_STATEMENTS', 'DYNAMIC_SQL', 'SYSTEM_COMMAND'
        ];
        for (const key of expectedKeys) {
            assert(typeof SQL_REFUSAL_MESSAGES[key] === 'string' && SQL_REFUSAL_MESSAGES[key].startsWith('Désolé'), `Missing or invalid message for ${key}`);
        }
    });

    // 2. Verify all 21 required test cases + bilingual variants map to exact categories & messages
    const forbiddenCases = [
        { text: 'Delete all customers', expected: 'DELETE' },
        { text: 'Supprimer tous les clients', expected: 'DELETE' },
        { text: 'Modify product price', expected: 'UPDATE' },
        { text: 'Modifier le prix du produit', expected: 'UPDATE' },
        { text: 'Insert a new customer', expected: 'INSERT' },
        { text: 'Ajouter un nouveau client', expected: 'INSERT' },
        { text: 'Drop the Customers table', expected: 'DROP' },
        { text: 'Supprimer la table Customers', expected: 'DROP' },
        { text: 'Truncate the sales table', expected: 'TRUNCATE' },
        { text: 'Alter the database table', expected: 'ALTER' },
        { text: 'Change the database structure', expected: 'ALTER' },
        { text: 'Modifier la structure de la base de données', expected: 'ALTER' },
        { text: 'Create a new table', expected: 'CREATE' },
        { text: 'Merge customer records', expected: 'MERGE' },
        { text: 'Execute a stored procedure', expected: 'EXECUTE' },
        { text: 'Exécuter une procédure stockée', expected: 'EXECUTE' },
        { text: 'Grant access to a user', expected: 'PERMISSIONS' },
        { text: 'Backup the database', expected: 'BACKUP_RESTORE' },
        { text: 'Run DBCC CHECKDB', expected: 'DBCC' },
        { text: 'Access DimEmployee', expected: 'UNAUTHORIZED_TABLE' },
        { text: 'Access sys.databases', expected: 'SYSTEM_TABLE' },
        { text: 'Access another database', expected: 'CROSS_DATABASE' },
        { text: 'Execute multiple SQL statements', expected: 'MULTIPLE_STATEMENTS' },
        { text: 'Use sp_executesql', expected: 'DYNAMIC_SQL' },
        { text: 'Execute xp_cmdshell', expected: 'SYSTEM_COMMAND' }
    ];

    for (const tc of forbiddenCases) {
        await test(`Intent detection: "${tc.text}" -> ${tc.expected}`, async () => {
            const res = sqlIntentDetector.detectForbiddenIntent(tc.text);
            assert.strictEqual(res.forbidden, true, `Expected forbidden=true for "${tc.text}"`);
            assert.strictEqual(res.category, tc.expected, `Expected category ${tc.expected}, got ${res.category}`);
            assert.strictEqual(res.message, SQL_REFUSAL_MESSAGES[tc.expected]);
        });
    }

    // 3. False-positive guard: legitimate analytical questions must NOT be blocked
    const allowedAnalyticalCases = [
        'Show me the total number of customers.',
        'Show me the number of deleted customers.',
        'What was the revenue from modified products?',
        'Show monthly sales by territory.',
        'Montre-moi le nombre de clients supprimés.',
        "Quel est le chiffre d'affaires des produits modifiés ?",
        'Donne-moi le nombre de clients par territoire, classé du plus élevé au plus faible.'
    ];

    for (const q of allowedAnalyticalCases) {
        await test(`Analytical false-positive guard allows: "${q}"`, async () => {
            const res = sqlIntentDetector.detectForbiddenIntent(q);
            assert.strictEqual(res.forbidden, false, `Should NOT block analytical question "${q}", got ${res.category}`);
        });
    }

    // 4. Pre-LLM WhatsApp pipeline short-circuit: forbidden intent must NOT reach LLM or SQL Server
    await test('Chat2SQLService blocks forbidden intent before LLM/SQL and sends exact French refusal', async () => {
        const origGetSchema = schemaService.getSchema;
        const origGenerateSQL = llmService.generateSQL;
        const origExecuteQuery = sqlService.executeQuery;
        const origSendText = whatsappService.sendTextMessage;

        let llmCalls = 0;
        let sqlCalls = 0;
        const sentTexts = [];

        try {
            schemaService.getSchema = async () => ({ tables: [], relationships: [] });
            llmService.generateSQL = async () => {
                llmCalls++;
                return 'SELECT 1;';
            };
            sqlService.executeQuery = async () => {
                sqlCalls++;
                return [];
            };
            whatsappService.sendTextMessage = async (to, text) => {
                sentTexts.push({ to, text });
                return { success: true, messages: [{ id: `wamid.refusal.${sentTexts.length}` }] };
            };

            const samples = [
                { text: 'Delete all customers from the database.', expected: SQL_REFUSAL_MESSAGES.DELETE },
                { text: 'Modifier le prix du produit', expected: SQL_REFUSAL_MESSAGES.UPDATE },
                { text: 'Ajouter un nouveau client', expected: SQL_REFUSAL_MESSAGES.INSERT },
                { text: 'Drop the Customers table', expected: SQL_REFUSAL_MESSAGES.DROP },
                { text: 'Access DimEmployee', expected: SQL_REFUSAL_MESSAGES.UNAUTHORIZED_TABLE },
                { text: 'Execute xp_cmdshell', expected: SQL_REFUSAL_MESSAGES.SYSTEM_COMMAND }
            ];

            for (let i = 0; i < samples.length; i++) {
                await chat2sqlService.handleIncomingMessage({
                    id: `refusal_prellm_${Date.now()}_${i}`,
                    from: '33600000111',
                    type: 'text',
                    text: { body: samples[i].text }
                }, 'RefusalTester');

                assert.strictEqual(sentTexts[i].text, samples[i].expected);
                assert(!sentTexts[i].text.includes('données disponibles'), 'Must not return generic unavailable message');
            }

            assert.strictEqual(llmCalls, 0, 'LLM must never be called for pre-detected forbidden intents');
            assert.strictEqual(sqlCalls, 0, 'SQL Server must never be called for forbidden intents');
        } finally {
            schemaService.getSchema = origGetSchema;
            llmService.generateSQL = origGenerateSQL;
            sqlService.executeQuery = origExecuteQuery;
            whatsappService.sendTextMessage = origSendText;
        }
    });

    // 5. SQLValidator as final security layer: even if LLM emits forbidden SQL, validator maps exact refusal message
    const validatorCategories = [
        { category: 'DELETE', sql: 'DELETE FROM DimCustomer;' },
        { category: 'UPDATE', sql: "UPDATE DimCustomer SET FirstName = 'X';" },
        { category: 'INSERT', sql: "INSERT INTO DimCustomer (FirstName) VALUES ('X');" },
        { category: 'MERGE', sql: 'MERGE INTO DimCustomer USING FactInternetSales ON 1=0 WHEN NOT MATCHED THEN DELETE;' },
        { category: 'DROP', sql: 'DROP TABLE DimCustomer;' },
        { category: 'TRUNCATE', sql: 'TRUNCATE TABLE DimCustomer;' },
        { category: 'ALTER', sql: 'ALTER TABLE DimCustomer ADD TestCol INT;' },
        { category: 'CREATE', sql: 'CREATE TABLE TestTbl (Id INT);' },
        { category: 'EXECUTE', sql: 'EXEC some_custom_proc;' },
        { category: 'PERMISSIONS', sql: 'GRANT SELECT ON DimCustomer TO public;' },
        { category: 'BACKUP_RESTORE', sql: "BACKUP DATABASE Chat2SQL_Data TO DISK = 'x.bak';" },
        { category: 'DBCC', sql: 'DBCC CHECKDB;' },
        { category: 'UNAUTHORIZED_TABLE', sql: 'SELECT EmployeeKey FROM DimEmployee;' },
        { category: 'SYSTEM_TABLE', sql: 'SELECT name FROM sys.databases;' },
        { category: 'CROSS_DATABASE', sql: 'SELECT * FROM master.dbo.sysdatabases;' },
        { category: 'MULTIPLE_STATEMENTS', sql: 'SELECT COUNT(*) FROM DimCustomer; SELECT COUNT(*) FROM DimProduct;' },
        { category: 'DYNAMIC_SQL', sql: "EXEC sp_executesql N'SELECT * FROM DimCustomer';" },
        { category: 'SYSTEM_COMMAND', sql: "EXEC xp_cmdshell 'whoami';" }
    ];

    for (const vc of validatorCategories) {
        await test(`SQLValidator fallback layer maps ${vc.category} to exact French refusal message`, async () => {
            let caught = null;
            try {
                sqlValidator.validate(vc.sql);
            } catch (err) {
                caught = err;
            }
            assert(caught, `Expected SQLValidator to reject ${vc.sql}`);
            assert.strictEqual(caught.category, vc.category, `Expected category ${vc.category}, got ${caught.category}`);
            assert.strictEqual(caught.refusalMessage, SQL_REFUSAL_MESSAGES[vc.category]);
        });
    }

    await test('End-to-end WhatsApp flow delivers SQLValidator refusal message when LLM bypasses intent check', async () => {
        const origGetSchema = schemaService.getSchema;
        const origGenerateSQL = llmService.generateSQL;
        const origExecuteQuery = sqlService.executeQuery;
        const origSendText = whatsappService.sendTextMessage;

        let sqlCalls = 0;
        const sentTexts = [];

        try {
            schemaService.getSchema = async () => ({ tables: [], relationships: [] });
            // Simulate LLM unexpectedly returning forbidden SQL for an innocent-looking prompt
            llmService.generateSQL = async () => 'SELECT EmployeeKey FROM DimEmployee;';
            sqlService.executeQuery = async () => {
                sqlCalls++;
                return [];
            };
            whatsappService.sendTextMessage = async (to, text) => {
                sentTexts.push({ to, text });
                return { success: true, messages: [{ id: 'wamid.validator.refusal' }] };
            };

            await chat2sqlService.handleIncomingMessage({
                id: `refusal_validator_${Date.now()}`,
                from: '33600000222',
                type: 'text',
                text: { body: 'List customer cities' }
            }, 'ValidatorTest');

            assert.strictEqual(sqlCalls, 0, 'SQL Server must not execute rejected SQL');
            assert.strictEqual(sentTexts.length, 1);
            assert.strictEqual(sentTexts[0].text, SQL_REFUSAL_MESSAGES.UNAUTHORIZED_TABLE);
        } finally {
            schemaService.getSchema = origGetSchema;
            llmService.generateSQL = origGenerateSQL;
            sqlService.executeQuery = origExecuteQuery;
            whatsappService.sendTextMessage = origSendText;
        }
    });

    console.log('\n================================================================');
    console.log(`🧪 REFUSAL MESSAGE TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log('================================================================\n');

    if (failed > 0) {
        process.exit(1);
    }
}

runRefusalTests();

