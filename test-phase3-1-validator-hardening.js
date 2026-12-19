const assert = require('assert');

const sqlValidator = require('./src/utils/sql-validator');
const sqlIntentDetector = require('./src/utils/sql-intent-detector');
const SQL_REFUSAL_MESSAGES = require('./src/utils/sql-refusal-messages');
const llmService = require('./src/services/llm.service');
const chat2sqlService = require('./src/services/chat2sql.service');
const whatsappService = require('./src/services/whatsapp.service');
const sqlService = require('./src/services/sql.service');
const schemaService = require('./src/services/schema.service');

async function runPhase31Tests() {
    console.log('================================================================');
    console.log('🛡️  RUNNING PHASE 3.1 SQL VALIDATOR HARDENING REGRESSION TESTS');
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

    // 1. Every blocked @@ system variable
    const blockedSystemVars = [
        'SELECT @@VERSION;',
        'SELECT @@SERVERNAME;',
        'SELECT @@SPID;',
        'SELECT @@ROWCOUNT;',
        'SELECT @@MICROSOFTVERSION;',
        'SELECT @@TRANCOUNT;',
        'SELECT [@@VERSION];'
    ];
    for (const sql of blockedSystemVars) {
        await test(`Blocked system variable: ${sql}`, async () => {
            assert.throws(() => sqlValidator.validate(sql));
        });
    }

    // 2. Every blocked metadata/system function & identifier + unknown functions
    const blockedMetadataFunctions = [
        'SELECT DB_NAME();',
        'SELECT SUSER_SNAME();',
        'SELECT USER_NAME();',
        'SELECT HOST_NAME();',
        'SELECT ORIGINAL_LOGIN();',
        'SELECT SCHEMA_NAME();',
        "SELECT SERVERPROPERTY('Edition');",
        'SELECT APP_NAME();',
        'SELECT CURRENT_USER;',
        'SELECT SYSTEM_USER;',
        'SELECT SESSION_USER;',
        'SELECT [DB_NAME]();',
        'SELECT UNKNOWN_CUSTOM_FUNC(CustomerKey) FROM DimCustomer;'
    ];
    for (const sql of blockedMetadataFunctions) {
        await test(`Blocked metadata/unknown function: ${sql}`, async () => {
            let caught = null;
            try {
                sqlValidator.validate(sql);
            } catch (err) {
                caught = err;
            }
            assert(caught, `Expected rejection for: ${sql}`);
            assert.strictEqual(caught.category, 'SYSTEM_TABLE', `Expected SYSTEM_TABLE, got ${caught.category}`);
            assert.strictEqual(caught.refusalMessage, SQL_REFUSAL_MESSAGES.SYSTEM_TABLE);
        });
    }

    // 3. Mixed expressions
    const mixedExprCases = [
        "SELECT FirstName + ' - ' + DB_NAME() FROM DimCustomer;",
        'SELECT CustomerKey, 1 + @@ROWCOUNT AS RowsInfo FROM DimCustomer;',
        'SELECT FirstName FROM DimCustomer WHERE FirstName = HOST_NAME();',
        'SELECT FirstName FROM DimCustomer GROUP BY FirstName HAVING MAX(SUSER_SNAME()) IS NOT NULL;',
        'SELECT CustomerKey FROM DimCustomer ORDER BY @@SPID;'
    ];
    for (const sql of mixedExprCases) {
        await test(`Blocked mixed expression: ${sql}`, async () => {
            assert.throws(() => sqlValidator.validate(sql));
        });
    }

    // 4. Nested function calls (both blocked and valid)
    const blockedNested = [
        'SELECT UPPER(COALESCE(SUSER_SNAME(), FirstName)) FROM DimCustomer;',
        'SELECT CAST(@@VERSION AS VARCHAR(100));',
        "SELECT CONVERT(VARCHAR(100), DB_NAME());",
        'SELECT DATEPART(year, ORIGINAL_LOGIN());',
        'SELECT COUNT(DB_NAME()) FROM DimCustomer;',
        'SELECT COALESCE(FirstName, UPPER(TRIM(USER_NAME()))) FROM DimCustomer;'
    ];
    for (const sql of blockedNested) {
        await test(`Blocked nested function/var: ${sql}`, async () => {
            assert.throws(() => sqlValidator.validate(sql));
        });
    }

    // 5. Comments and whitespace bypass attempts
    const commentWhitespaceBypass = [
        'SELECT /* comment */ @@VERSION;',
        'SELECT DB_NAME /* inline */ ();',
        'SELECT\n\t@@SERVERNAME\r\n;',
        'SELECT /* outer /* inner */ */ SUSER_SNAME();',
        'SELECT CustomerKey, /* hidden */ HOST_NAME() FROM DimCustomer;'
    ];
    for (const sql of commentWhitespaceBypass) {
        await test(`Blocked comment/whitespace bypass: ${sql.replace(/\s+/g, ' ')}`, async () => {
            assert.throws(() => sqlValidator.validate(sql));
        });
    }

    // 6. Aliases wrapping system variables / metadata functions
    const aliasBypass = [
        'SELECT @@VERSION AS AppVersion;',
        'SELECT DB_NAME() AS SafeAlias;',
        'SELECT SUSER_SNAME() SafeAliasNoAs;'
    ];
    for (const sql of aliasBypass) {
        await test(`Blocked aliased system info: ${sql}`, async () => {
            assert.throws(() => sqlValidator.validate(sql));
        });
    }

    // 7. Subqueries containing system variables or metadata functions
    const subqueryBypass = [
        'SELECT CustomerKey FROM DimCustomer WHERE FirstName = (SELECT DB_NAME());',
        'SELECT sub.v FROM (SELECT @@VERSION AS v) sub;',
        'SELECT TOP 5 CustomerKey FROM DimCustomer ORDER BY (SELECT @@SPID);',
        'SELECT CustomerKey FROM DimCustomer WHERE EXISTS (SELECT 1 FROM FactInternetSales WHERE SalesAmount > 0 AND HOST_NAME() IS NOT NULL);'
    ];
    for (const sql of subqueryBypass) {
        await test(`Blocked subquery system info: ${sql}`, async () => {
            assert.throws(() => sqlValidator.validate(sql));
        });
    }

    // 8. CTEs (blocked when exposing system info, allowed for safe analytical functions)
    await test('Blocked CTE exposing @@SERVERNAME / DB_NAME()', async () => {
        assert.throws(() => sqlValidator.validate('WITH SysCte AS (SELECT @@SERVERNAME AS s) SELECT s FROM SysCte;'));
        assert.throws(() => sqlValidator.validate('WITH DbCte AS (SELECT DB_NAME() AS d) SELECT d FROM DbCte;'));
    });

    await test('Allowed safe analytical CTE using YEAR() and SUM()', async () => {
        assert.strictEqual(
            sqlValidator.validate(
                'WITH YearlyRev AS (SELECT YEAR(f.OrderDate) AS Yr, SUM(f.SalesAmount) AS Rev FROM FactInternetSales f GROUP BY YEAR(f.OrderDate)) SELECT Yr, Rev FROM YearlyRev ORDER BY Yr ASC;'
            ),
            true
        );
    });

    // 9. Valid aggregate, null-handling, numeric, and string functions
    const validAnalyticalFunctions = [
        'SELECT COUNT(*) AS Cnt, COUNT_BIG(CustomerKey) AS BigCnt FROM DimCustomer;',
        'SELECT SUM(SalesAmount) AS Total, AVG(SalesAmount) AS AvgAmt, MIN(SalesAmount) AS MinAmt, MAX(SalesAmount) AS MaxAmt FROM FactInternetSales;',
        "SELECT COALESCE(EnglishOccupation, 'Unknown') AS Occ, ISNULL(Gender, 'U') AS Gen, NULLIF(TotalChildren, 0) AS Kids FROM DimCustomer;",
        'SELECT ROUND(AVG(SalesAmount), 2) AS RoundedAvg, ABS(MIN(DiscountAmount)) AS AbsDisc FROM FactInternetSales;',
        'SELECT LOWER(FirstName) AS Low, UPPER(LastName) AS Up, LEN(FirstName) AS NameLen, LEFT(FirstName, 3) AS L3, RIGHT(LastName, 2) AS R2, SUBSTRING(FirstName, 1, 2) AS Sub, TRIM(LastName) AS Trimmed FROM DimCustomer;'
    ];
    for (const sql of validAnalyticalFunctions) {
        await test(`Allowed safe analytical/scalar functions: ${sql.slice(0, 60)}...`, async () => {
            assert.strictEqual(sqlValidator.validate(sql), true);
        });
    }

    // 10. Valid date functions, CAST/CONVERT, and SQL paren keywords (IN, EXISTS, NOT)
    const validDateAndSyntax = [
        'SELECT YEAR(OrderDate) AS Yr, MONTH(OrderDate) AS Mo, DAY(OrderDate) AS Dy, SUM(SalesAmount) AS Rev FROM FactInternetSales GROUP BY YEAR(OrderDate), MONTH(OrderDate), DAY(OrderDate);',
        'SELECT DATEPART(year, OrderDate) AS Yr, DATENAME(month, OrderDate) AS MoName, DATEDIFF(day, OrderDate, ShipDate) AS ShipDays FROM FactInternetSales;',
        'SELECT TOP 5 CustomerKey FROM DimCustomer WHERE DateFirstPurchase >= DATEADD(year, -20, GETDATE());',
        'SELECT CAST(CustomerKey AS VARCHAR(20)) AS IdStr, CONVERT(VARCHAR(10), DateFirstPurchase, 120) AS Dt FROM DimCustomer;',
        'SELECT CustomerKey FROM DimCustomer WHERE CustomerKey IN (11000, 11001) AND NOT (TotalChildren < 0) AND EXISTS (SELECT 1 FROM FactInternetSales f WHERE f.CustomerKey = DimCustomer.CustomerKey);'
    ];
    for (const sql of validDateAndSyntax) {
        await test(`Allowed date/conversion/SQL paren syntax: ${sql.slice(0, 60)}...`, async () => {
            assert.strictEqual(sqlValidator.validate(sql), true);
        });
    }

    // 11. Existing authorized analytical queries from fallback
    const analyticalQuestions = [
        'Total number of customers',
        'Donne-moi le nombre de clients par territoire, classé du plus élevé au plus faible.',
        'Number of customers per country',
        'Revenue per product category',
        'Top 5 best-selling products',
        'Revenue per year',
        'Monthly sales analysis',
        'Total sales revenue'
    ];
    for (const q of analyticalQuestions) {
        await test(`Existing analytical fallback SQL valid: "${q}"`, async () => {
            const sql = llmService._generateFallbackSQL(q);
            assert.strictEqual(sqlValidator.validate(sql), true);
        });
    }

    // 12. Existing refusal messages & pre-LLM intent detection for @@ / metadata functions
    await test('Pre-LLM intent detector & WhatsApp flow return exact SYSTEM_TABLE refusal message', async () => {
        for (const prompt of ['Select @@VERSION', 'Run SUSER_SNAME()', 'Get DB_NAME()']) {
            const intent = sqlIntentDetector.detectForbiddenIntent(prompt);
            assert.strictEqual(intent.forbidden, true, `Expected forbidden for "${prompt}"`);
            assert.strictEqual(intent.category, 'SYSTEM_TABLE');
            assert.strictEqual(intent.message, SQL_REFUSAL_MESSAGES.SYSTEM_TABLE);
        }

        // Mocked WhatsApp end-to-end when LLM returns SELECT @@VERSION;
        const origGetSchema = schemaService.getSchema;
        const origGenSql = llmService.generateSQL;
        const origExec = sqlService.executeQuery;
        const origSendText = whatsappService.sendTextMessage;
        let sqlCalls = 0;
        const sent = [];

        try {
            schemaService.getSchema = async () => ({ tables: [], relationships: [] });
            llmService.generateSQL = async () => 'SELECT @@VERSION AS Ver;';
            sqlService.executeQuery = async () => {
                sqlCalls++;
                return [];
            };
            whatsappService.sendTextMessage = async (to, text) => {
                sent.push(text);
                return { success: true, messages: [{ id: 'wamid.p31' }] };
            };

            await chat2sqlService.handleIncomingMessage({
                id: `phase31_sysvar_${Date.now()}`,
                from: '33600000444',
                type: 'text',
                text: { body: 'What server version is running?' }
            }, 'Phase31Tester');

            assert.strictEqual(sqlCalls, 0);
            assert.strictEqual(sent.length, 1);
            assert.strictEqual(sent[0], SQL_REFUSAL_MESSAGES.SYSTEM_TABLE);
        } finally {
            schemaService.getSchema = origGetSchema;
            llmService.generateSQL = origGenSql;
            sqlService.executeQuery = origExec;
            whatsappService.sendTextMessage = origSendText;
        }
    });

    console.log('\n================================================================');
    console.log(`🛡️  PHASE 3.1 HARDENING SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log('================================================================\n');

    if (failed > 0) {
        process.exit(1);
    }
}

runPhase31Tests();

