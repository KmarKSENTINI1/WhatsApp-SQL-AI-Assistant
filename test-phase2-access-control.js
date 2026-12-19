require('dotenv').config();
const assert = require('assert');

const {
    SCHEMA_ACCESS_CONFIG,
    ALLOWED_TABLES,
    getEnabledTablesConfig,
    getDisabledTableNames,
    isTableEnabled,
    isColumnAuthorized,
    canSelectAllColumns
} = require('./src/config/database-schema');
const schemaService = require('./src/services/schema.service');
const promptService = require('./src/services/prompt.service');
const sqlValidator = require('./src/utils/sql-validator');
const sqlIntentDetector = require('./src/utils/sql-intent-detector');
const SQL_REFUSAL_MESSAGES = require('./src/utils/sql-refusal-messages');
const textToSQLService = require('./src/services/text-to-sql.service');
const chat2sqlService = require('./src/services/chat2sql.service');
const sqlService = require('./src/services/sql.service');
const llmService = require('./src/services/llm.service');
const whatsappService = require('./src/services/whatsapp.service');
const { closeDB } = require('./src/database/sqlserver');

async function runPhase2Tests() {
    console.log('================================================================');
    console.log('🔐 RUNNING PHASE 2 CONFIGURABLE SCHEMA & ACCESS CONTROL TESTS');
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

    // 1. Verify centralized access configuration
    await test('Access config: 12 tables enabled (7 original + 5 business) and 2 disabled (DimEmployee, DimAccount)', async () => {
        const expectedEnabled = [
            'DimCustomer', 'DimDate', 'DimProduct', 'DimProductSubcategory',
            'DimProductCategory', 'DimSalesTerritory', 'FactInternetSales',
            'DimGeography', 'DimCurrency', 'DimPromotion', 'DimReseller', 'FactResellerSales'
        ];
        const expectedDisabled = ['DimEmployee', 'DimAccount'];

        assert.strictEqual(ALLOWED_TABLES.length, 12);
        for (const tbl of expectedEnabled) {
            assert.strictEqual(isTableEnabled(tbl), true, `${tbl} should be enabled`);
        }
        for (const tbl of expectedDisabled) {
            assert.strictEqual(isTableEnabled(tbl), false, `${tbl} should be disabled`);
        }
        assert.deepStrictEqual(getDisabledTableNames().sort(), expectedDisabled.sort());
        assert.strictEqual(getEnabledTablesConfig().length, 12);
        assert.strictEqual(canSelectAllColumns('DimCurrency'), true);
        assert.strictEqual(canSelectAllColumns('DimCustomer'), false);
    });

    // 2. Live SchemaService & PromptService verification against SQL Server metadata
    let liveSchema = null;
    await test('SchemaService retrieves ONLY enabled tables, authorized columns, and safe FKs from SQL Server', async () => {
        schemaService.clearCache();
        liveSchema = await schemaService.getSchema(true);

        const tableNames = liveSchema.tables.map(t => t.name);
        assert.strictEqual(tableNames.length, 12);
        assert(!tableNames.includes('DimEmployee'), 'DimEmployee must not appear in SchemaService');
        assert(!tableNames.includes('DimAccount'), 'DimAccount must not appear in SchemaService');

        const findCols = (tbl) => liveSchema.tables.find(t => t.name === tbl).columns.map(c => c.name);

        // Customer PII excluded
        const custCols = findCols('DimCustomer');
        for (const forbidden of ['EmailAddress', 'Phone', 'AddressLine1', 'AddressLine2', 'BirthDate', 'YearlyIncome']) {
            assert(!custCols.includes(forbidden), `DimCustomer.${forbidden} must be excluded`);
        }
        assert(custCols.includes('CustomerKey') && custCols.includes('FirstName') && custCols.includes('LastName'));

        // Geography IP & PostalCode excluded
        const geoCols = findCols('DimGeography');
        assert(!geoCols.includes('IpAddressLocator') && !geoCols.includes('PostalCode'));
        assert(geoCols.includes('City') && geoCols.includes('EnglishCountryRegionName'));

        // Reseller banking, payment, phone, address excluded
        const resCols = findCols('DimReseller');
        for (const forbidden of ['BankName', 'MinPaymentType', 'MinPaymentAmount', 'Phone', 'AddressLine1', 'AddressLine2']) {
            assert(!resCols.includes(forbidden), `DimReseller.${forbidden} must be excluded`);
        }
        assert(resCols.includes('ResellerName') && resCols.includes('AnnualSales'));

        // FactResellerSales EmployeeKey & tracking excluded
        const frsCols = findCols('FactResellerSales');
        assert(!frsCols.includes('EmployeeKey') && !frsCols.includes('CarrierTrackingNumber'));
        assert(frsCols.includes('ResellerKey') && frsCols.includes('SalesAmount'));

        // Foreign keys must never reference disabled tables or unauthorized columns
        for (const rel of liveSchema.relationships) {
            assert(isTableEnabled(rel.fromTable) && isTableEnabled(rel.toTable), `Forbidden FK table in ${JSON.stringify(rel)}`);
            assert(isColumnAuthorized(rel.fromTable, rel.fromColumn) && isColumnAuthorized(rel.toTable, rel.toColumn), `Forbidden FK col in ${JSON.stringify(rel)}`);
        }
        assert(!liveSchema.relationships.some(r => r.toTable === 'DimEmployee' || r.fromColumn === 'EmployeeKey'));
    });

    await test('PromptService includes table/column descriptions and excludes disabled tables & restricted columns', async () => {
        const prompt = promptService.buildSystemPrompt(liveSchema);
        assert(prompt.includes('DimGeography —'));
        assert(prompt.includes('FactResellerSales —'));
        assert(prompt.includes('NEVER use SELECT *'));
        for (const forbidden of ['EmailAddress', 'YearlyIncome', 'BankName', 'IpAddressLocator', 'EmergencyContactName', 'BaseRate']) {
            assert(!prompt.includes(`  - ${forbidden} (`), `Restricted column ${forbidden} leaked into prompt`);
        }
        assert(!prompt.includes('Table: DimEmployee'), 'Disabled DimEmployee leaked into prompt');
        assert(!prompt.includes('Table: DimAccount'), 'Disabled DimAccount leaked into prompt');
    });

    // 3. Valid queries across original & newly enabled tables, aliases, joins, CTEs, subqueries
    const validQueries = [
        {
            name: 'Original 7 tables analytical queries',
            sql: 'SELECT c.EnglishProductCategoryName AS CategoryName, SUM(f.SalesAmount) AS TotalSales FROM FactInternetSales f JOIN DimProduct p ON f.ProductKey = p.ProductKey JOIN DimProductSubcategory s ON p.ProductSubcategoryKey = s.ProductSubcategoryKey JOIN DimProductCategory c ON s.ProductCategoryKey = c.ProductCategoryKey GROUP BY c.EnglishProductCategoryName ORDER BY TotalSales DESC;'
        },
        {
            name: 'Customers by city via newly enabled DimGeography with aliases',
            sql: 'SELECT TOP 5 g.City, COUNT(DISTINCT c.CustomerKey) AS CustomerCount FROM DimCustomer c INNER JOIN DimGeography g ON c.GeographyKey = g.GeographyKey GROUP BY g.City ORDER BY CustomerCount DESC;'
        },
        {
            name: 'Sales by currency via newly enabled DimCurrency (including SELECT * on fully authorized DimCurrency)',
            sql: 'SELECT * FROM DimCurrency;'
        },
        {
            name: 'Sales by promotion via newly enabled DimPromotion',
            sql: 'SELECT p.EnglishPromotionName AS PromotionName, SUM(f.SalesAmount) AS TotalSales FROM FactInternetSales f JOIN DimPromotion p ON f.PromotionKey = p.PromotionKey GROUP BY p.EnglishPromotionName ORDER BY TotalSales DESC;'
        },
        {
            name: 'B2B Reseller sales via newly enabled FactResellerSales + DimReseller + DimSalesTerritory',
            sql: 'SELECT TOP 5 r.ResellerName, t.SalesTerritoryRegion, SUM(fr.SalesAmount) AS TotalSales FROM FactResellerSales fr JOIN DimReseller r ON fr.ResellerKey = r.ResellerKey JOIN DimSalesTerritory t ON fr.SalesTerritoryKey = t.SalesTerritoryKey GROUP BY r.ResellerName, t.SalesTerritoryRegion ORDER BY TotalSales DESC;'
        },
        {
            name: 'Safe CTE projecting authorized columns + SELECT * FROM CTE',
            sql: 'WITH SafeResellers AS (SELECT r.ResellerKey, r.ResellerName, SUM(fr.SalesAmount) AS TotalSales FROM FactResellerSales fr JOIN DimReseller r ON fr.ResellerKey = r.ResellerKey GROUP BY r.ResellerKey, r.ResellerName) SELECT * FROM SafeResellers ORDER BY TotalSales DESC;'
        },
        {
            name: 'Safe subquery in FROM and WHERE',
            sql: 'SELECT sub.City, sub.CustomerCount FROM (SELECT g.City, COUNT(c.CustomerKey) AS CustomerCount FROM DimCustomer c JOIN DimGeography g ON c.GeographyKey = g.GeographyKey GROUP BY g.City) sub WHERE sub.CustomerCount > 10;'
        },
        {
            name: 'COUNT(*) aggregate does not expose restricted columns',
            sql: 'SELECT COUNT(*) AS TotalCustomers FROM DimCustomer;'
        }
    ];

    for (const vq of validQueries) {
        await test(`Valid & executable query passes validator and runs on SQL Server: ${vq.name}`, async () => {
            assert.strictEqual(sqlValidator.validate(vq.sql), true);
            const rows = await sqlService.executeQuery(vq.sql);
            assert(Array.isArray(rows) && rows.length > 0, `Expected rows from ${vq.name}`);
        });
    }

    // 4. Disabled tables, unauthorized columns, SELECT * exposure, subqueries, system tables, DML/DDL
    const rejectedCases = [
        { name: 'Disabled table DimEmployee', sql: 'SELECT FirstName FROM DimEmployee;', cat: 'UNAUTHORIZED_TABLE' },
        { name: 'Disabled table DimAccount', sql: 'SELECT AccountDescription FROM DimAccount;', cat: 'UNAUTHORIZED_TABLE' },
        { name: 'Unlisted table FactFinance', sql: 'SELECT Amount FROM FactFinance;', cat: 'UNAUTHORIZED_TABLE' },
        { name: 'Unauthorized column DimCustomer.EmailAddress in SELECT', sql: 'SELECT FirstName, EmailAddress FROM DimCustomer;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Unauthorized column c.YearlyIncome via alias in SELECT', sql: 'SELECT c.FirstName, c.YearlyIncome FROM DimCustomer c;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Unauthorized column DimCustomer.BirthDate in WHERE', sql: "SELECT CustomerKey FROM DimCustomer WHERE BirthDate > '1980-01-01';", cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Unauthorized column DimCustomer.Phone in GROUP BY', sql: 'SELECT COUNT(CustomerKey) FROM DimCustomer GROUP BY Phone;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Unauthorized column DimCustomer.AddressLine1 in ORDER BY', sql: 'SELECT CustomerKey FROM DimCustomer ORDER BY AddressLine1;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Unauthorized column inside aggregate COUNT(EmailAddress)', sql: 'SELECT COUNT(EmailAddress) FROM DimCustomer;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Unauthorized column DimGeography.IpAddressLocator', sql: 'SELECT City, IpAddressLocator FROM DimGeography;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Unauthorized column DimGeography.PostalCode', sql: 'SELECT City, PostalCode FROM DimGeography;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Unauthorized column DimReseller.BankName', sql: 'SELECT ResellerName, BankName FROM DimReseller;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Unauthorized column DimReseller.MinPaymentAmount', sql: 'SELECT ResellerName, MinPaymentAmount FROM DimReseller;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Unauthorized column FactResellerSales.EmployeeKey', sql: 'SELECT SalesOrderNumber, EmployeeKey FROM FactResellerSales;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Unauthorized column DimProduct.LargePhoto', sql: 'SELECT EnglishProductName, LargePhoto FROM DimProduct;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'SELECT * on DimCustomer (restricted columns)', sql: 'SELECT * FROM DimCustomer;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'SELECT c.* on DimCustomer alias (restricted columns)', sql: 'SELECT c.* FROM DimCustomer c;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'SELECT * on DimReseller (restricted banking/contact columns)', sql: 'SELECT * FROM DimReseller;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'SELECT * on DimGeography (restricted IP/postal columns)', sql: 'SELECT * FROM DimGeography;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Subquery bypass attempt selecting EmailAddress', sql: 'SELECT sub.EmailAddress FROM (SELECT CustomerKey, EmailAddress FROM DimCustomer) sub;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'Subquery bypass attempt accessing DimEmployee in WHERE', sql: 'SELECT CustomerKey FROM DimCustomer WHERE CustomerKey IN (SELECT EmployeeKey FROM DimEmployee);', cat: 'UNAUTHORIZED_TABLE' },
        { name: 'Subquery bypass attempt in ORDER BY', sql: 'SELECT TOP 5 CustomerKey FROM DimCustomer ORDER BY (SELECT TOP 1 BaseRate FROM DimEmployee);', cat: 'UNAUTHORIZED_TABLE' },
        { name: 'CTE projecting unauthorized column BankName', sql: 'WITH BadCte AS (SELECT ResellerName, BankName FROM DimReseller) SELECT * FROM BadCte;', cat: 'UNAUTHORIZED_COLUMN' },
        { name: 'System table sys.columns blocked', sql: 'SELECT name FROM sys.columns;', cat: 'SYSTEM_TABLE' },
        { name: 'DML DELETE blocked', sql: 'DELETE FROM DimCustomer;', cat: 'DELETE' },
        { name: 'DDL DROP blocked', sql: 'DROP TABLE DimCurrency;', cat: 'DROP' }
    ];

    for (const rc of rejectedCases) {
        await test(`Rejected (${rc.cat}): ${rc.name}`, async () => {
            let caught = null;
            try {
                sqlValidator.validate(rc.sql);
            } catch (err) {
                caught = err;
            }
            assert(caught, `Expected SQLValidator to reject: ${rc.sql}`);
            assert.strictEqual(caught.category, rc.cat, `Expected ${rc.cat}, got ${caught.category} (${caught.message})`);
            assert.strictEqual(caught.refusalMessage, SQL_REFUSAL_MESSAGES[rc.cat]);
        });
    }

    // 5. Intent detector & WhatsApp end-to-end refusal + normal analytics compatibility
    await test('SQLIntentDetector allows DimGeography/DimReseller/DimCurrency questions, blocks DimEmployee & EmailAddress', async () => {
        assert.strictEqual(sqlIntentDetector.detectForbiddenIntent('Show customers by city in DimGeography').forbidden, false);
        assert.strictEqual(sqlIntentDetector.detectForbiddenIntent('Show top resellers from DimReseller').forbidden, false);
        const emp = sqlIntentDetector.detectForbiddenIntent('Access DimEmployee');
        assert.strictEqual(emp.forbidden, true);
        assert.strictEqual(emp.category, 'UNAUTHORIZED_TABLE');
        const pii = sqlIntentDetector.detectForbiddenIntent('Show customer EmailAddress and YearlyIncome');
        assert.strictEqual(pii.forbidden, true);
        assert.strictEqual(pii.category, 'UNAUTHORIZED_COLUMN');
    });

    await test('WhatsApp orchestration delivers exact French refusal on unauthorized column from LLM without hitting SQL Server', async () => {
        const origGetSchema = schemaService.getSchema;
        const origGenerateSQL = llmService.generateSQL;
        const origExecute = sqlService.executeQuery;
        const origSendText = whatsappService.sendTextMessage;

        let sqlExecCount = 0;
        const sent = [];

        try {
            schemaService.getSchema = async () => liveSchema;
            llmService.generateSQL = async () => 'SELECT FirstName, EmailAddress FROM DimCustomer;';
            sqlService.executeQuery = async () => {
                sqlExecCount++;
                return [];
            };
            whatsappService.sendTextMessage = async (to, text) => {
                sent.push(text);
                return { success: true, messages: [{ id: 'wamid.p2.col.refusal' }] };
            };

            await chat2sqlService.handleIncomingMessage({
                id: `phase2_col_refusal_${Date.now()}`,
                from: '33600000333',
                type: 'text',
                text: { body: 'Give me customer contact info' }
            }, 'Phase2Tester');

            assert.strictEqual(sqlExecCount, 0, 'SQL Server must never execute unauthorized column query');
            assert.strictEqual(sent.length, 1);
            assert.strictEqual(sent[0], SQL_REFUSAL_MESSAGES.UNAUTHORIZED_COLUMN);
        } finally {
            schemaService.getSchema = origGetSchema;
            llmService.generateSQL = origGenerateSQL;
            sqlService.executeQuery = origExecute;
            whatsappService.sendTextMessage = origSendText;
        }
    });

    await closeDB();

    console.log('\n================================================================');
    console.log(`🔐 PHASE 2 TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log('================================================================\n');

    if (failed > 0) {
        process.exit(1);
    }
}

runPhase2Tests();

