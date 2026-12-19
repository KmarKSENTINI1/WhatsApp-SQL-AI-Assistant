const assert = require('assert');
const axios = require('axios');
const llmConfig = require('./src/config/llm');
const llmService = require('./src/services/llm.service');
const textToSQLService = require('./src/services/text-to-sql.service');
const chat2sqlService = require('./src/services/chat2sql.service');
const schemaService = require('./src/services/schema.service');
const sqlValidator = require('./src/utils/sql-validator');
const sqlServer = require('./src/database/sqlserver');
const whatsappService = require('./src/services/whatsapp.service');
const chartService = require('./src/services/chart.service');

let passed = 0;
let failed = 0;

const MOCK_SCHEMA = {
    tables: [
        {
            name: 'DimCustomer',
            description: 'Customer dimension',
            columns: [
                { name: 'CustomerKey', type: 'int', nullable: false, isPrimaryKey: true },
                { name: 'FirstName', type: 'nvarchar', nullable: true, isPrimaryKey: false },
                { name: 'LastName', type: 'nvarchar', nullable: true, isPrimaryKey: false },
                { name: 'GeographyKey', type: 'int', nullable: true, isPrimaryKey: false }
            ]
        },
        {
            name: 'FactInternetSales',
            description: 'Internet sales fact',
            columns: [
                { name: 'SalesOrderNumber', type: 'nvarchar', nullable: false, isPrimaryKey: true },
                { name: 'CustomerKey', type: 'int', nullable: false, isPrimaryKey: false },
                { name: 'ProductKey', type: 'int', nullable: false, isPrimaryKey: false },
                { name: 'SalesAmount', type: 'money', nullable: false, isPrimaryKey: false },
                { name: 'OrderQuantity', type: 'smallint', nullable: false, isPrimaryKey: false }
            ]
        },
        {
            name: 'DimProduct',
            description: 'Product dimension',
            columns: [
                { name: 'ProductKey', type: 'int', nullable: false, isPrimaryKey: true },
                { name: 'EnglishProductName', type: 'nvarchar', nullable: true, isPrimaryKey: false }
            ]
        },
        {
            name: 'DimReseller',
            description: 'Reseller dimension',
            columns: [
                { name: 'ResellerKey', type: 'int', nullable: false, isPrimaryKey: true },
                { name: 'ResellerName', type: 'nvarchar', nullable: true, isPrimaryKey: false }
            ]
        },
        {
            name: 'FactResellerSales',
            description: 'Reseller sales fact',
            columns: [
                { name: 'ResellerKey', type: 'int', nullable: false, isPrimaryKey: true },
                { name: 'SalesAmount', type: 'money', nullable: false, isPrimaryKey: false }
            ]
        },
        {
            name: 'DimGeography',
            description: 'Geography dimension',
            columns: [
                { name: 'GeographyKey', type: 'int', nullable: false, isPrimaryKey: true },
                { name: 'City', type: 'nvarchar', nullable: true, isPrimaryKey: false }
            ]
        }
    ],
    relationships: []
};

async function runTest(name, fn) {
    try {
        await fn();
        console.log(`✅ PASS: ${name}`);
        passed++;
    } catch (error) {
        console.error(`❌ FAIL: ${name}`);
        console.error(`   ${error.stack || error.message}`);
        failed++;
    }
}

async function runSuite() {
    console.log('\n============================================================');
    console.log('🧪 TOP-N CUSTOMER FALLBACK & CLARIFICATION REGRESSION SUITE');
    console.log('============================================================\n');

    const origGetSchema = schemaService.getSchema.bind(schemaService);
    const origConnectDB = sqlServer.connectDB;
    const origSendText = whatsappService.sendTextMessage.bind(whatsappService);
    const origSendImage = whatsappService.sendImageMessage.bind(whatsappService);
    const origGeneratePNG = chartService.generateChartPNG.bind(chartService);
    const origAxiosPost = axios.post;
    const origGeminiKey = llmConfig.geminiApiKey;
    const origGeminiRetries = llmConfig.geminiMaxRetries;

    try {
        // 1. Top 5 customers by total sales
        await runTest('1. Top 5 customers by total sales generates valid SalesAmount SQL', async () => {
            const variants = [
                'What are the top 5 customers by total sales?',
                'Give me the top 5 customers with the highest sales.'
            ];
            for (const q of variants) {
                const sql = llmService._generateFallbackSQL(q);
                assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(sql), `Expected TOP 5 for: ${q}`);
                assert.ok(/\bSUM\s*\(\s*f\.SalesAmount\s*\)\s+AS\s+TotalSales\b/i.test(sql));
                assert.ok(/\bFROM\s+FactInternetSales\b/i.test(sql));
                assert.ok(/\bJOIN\s+DimCustomer\b/i.test(sql));
                assert.ok(/\bGROUP\s+BY\s+c\.CustomerKey,\s*c\.FirstName,\s*c\.LastName\b/i.test(sql));
                assert.ok(/\bORDER\s+BY\s+TotalSales\s+DESC\b/i.test(sql));
                assert.strictEqual(sqlValidator.validate(sql), true);
            }

            const sql3 = llmService._generateFallbackSQL('Which are the top 3 customers by sales amount?');
            assert.ok(/\bSELECT\s+TOP\s+3\b/i.test(sql3));
            assert.strictEqual(sqlValidator.validate(sql3), true);
        });

        // 2. Top 10 customers by revenue
        await runTest('2. Top 10 customers by revenue generates valid TOP 10 SQL', async () => {
            const sql = llmService._generateFallbackSQL('Show the top 10 customers by revenue.');
            assert.ok(/\bSELECT\s+TOP\s+10\b/i.test(sql));
            assert.ok(/\bSUM\s*\(\s*f\.SalesAmount\s*\)\s+AS\s+TotalSales\b/i.test(sql));
            assert.ok(/\bORDER\s+BY\s+TotalSales\s+DESC\b/i.test(sql));
            assert.strictEqual(sqlValidator.validate(sql), true);
        });

        // 3. Top 3 customers by number of orders (+ most orders variant)
        await runTest('3. Top 3 customers by number of orders & most orders use COUNT(DISTINCT SalesOrderNumber)', async () => {
            const sql3 = llmService._generateFallbackSQL('Top 3 customers by number of orders.');
            assert.ok(/\bSELECT\s+TOP\s+3\b/i.test(sql3));
            assert.ok(/\bCOUNT\s*\(\s*DISTINCT\s+f\.SalesOrderNumber\s*\)\s+AS\s+OrderCount\b/i.test(sql3));
            assert.ok(!/SUM\s*\(\s*f\.SalesAmount\s*\)/i.test(sql3), 'Must not confuse order count with sales amount');
            assert.ok(/\bORDER\s+BY\s+OrderCount\s+DESC\b/i.test(sql3));
            assert.strictEqual(sqlValidator.validate(sql3), true);

            const sql5 = llmService._generateFallbackSQL('Top 5 customers by number of orders.');
            assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(sql5));
            assert.strictEqual(sqlValidator.validate(sql5), true);

            const sqlMost = llmService._generateFallbackSQL('Customers with the most orders.');
            assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(sqlMost));
            assert.ok(/\bCOUNT\s*\(\s*DISTINCT\s+f\.SalesOrderNumber\s*\)/i.test(sqlMost));
            assert.strictEqual(sqlValidator.validate(sqlMost), true);
        });

        // 4. Ambiguous top 5 customers / best customers
        await runTest('4. Ambiguous customer ranking triggers clarification without executing SQL (incl. Gemini 429 fallback)', async () => {
            let dbCalls = 0;
            const sentMessages = [];

            schemaService.getSchema = async () => MOCK_SCHEMA;
            sqlServer.connectDB = async () => {
                dbCalls++;
                return { request: () => ({ query: async () => ({ recordset: [] }) }) };
            };
            whatsappService.sendTextMessage = async (to, text) => {
                sentMessages.push(text);
                return { success: true, messages: [{ id: 'wamid.clarify.1' }] };
            };
            chartService.generateChartPNG = async () => null;
            llmConfig.geminiApiKey = 'dummy-gemini-key-429';
            llmConfig.geminiMaxRetries = 0;
            axios.post = async () => {
                const err = new Error('Quota exceeded');
                err.response = { status: 429, data: { error: { message: 'Resource exhausted' } } };
                throw err;
            };

            const ambiguousQuestions = [
                'Show me the top 5 customers.',
                'Who are the best customers?'
            ];

            for (let i = 0; i < ambiguousQuestions.length; i++) {
                const q = ambiguousQuestions[i];
                assert.strictEqual(llmService._generateFallbackSQL(q), 'CANNOT_ANSWER');

                await chat2sqlService.handleIncomingMessage({
                    id: `wamid_ambig_${i}_${Date.now()}`,
                    from: '33688880001',
                    type: 'text',
                    text: { body: q }
                });
            }

            assert.strictEqual(dbCalls, 0, 'Ambiguous questions must never hit SQL Server');
            assert.strictEqual(sentMessages.length, 2);
            for (const msg of sentMessages) {
                assert.ok(msg.toLowerCase().includes('total sales'), `Expected sales option in clarification: ${msg}`);
                assert.ok(msg.toLowerCase().includes('number of orders'), `Expected orders option in clarification: ${msg}`);
                assert.ok(!msg.includes('Resource exhausted'), 'Must never expose internal LLM error');
            }
        });

        // 5. Invalid or excessive TOP N values
        await runTest('5. Invalid (<=0) TOP N returns CANNOT_ANSWER; excessive (>100) TOP N clamps safely to 100', async () => {
            const sqlExcessive = llmService._generateFallbackSQL('What are the top 500 customers by total sales?');
            assert.ok(/\bSELECT\s+TOP\s+100\b/i.test(sqlExcessive), `Expected TOP 100 clamp, got: ${sqlExcessive}`);
            assert.strictEqual(sqlValidator.validate(sqlExcessive), true);

            assert.strictEqual(
                llmService._generateFallbackSQL('What are the top 0 customers by total sales?'),
                'CANNOT_ANSWER'
            );
            assert.strictEqual(
                llmService._generateFallbackSQL('Show the top -5 customers by revenue.'),
                'CANNOT_ANSWER'
            );
        });

        // 6. Existing reseller, product, and city ranking patterns
        await runTest('6. Existing reseller, product, and city ranking patterns remain intact & valid', async () => {
            const resellerSql = llmService._generateFallbackSQL('Who are the top 5 resellers by total reseller sales amount?');
            assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(resellerSql));
            assert.ok(/\bFROM\s+FactResellerSales\b/i.test(resellerSql));
            assert.strictEqual(sqlValidator.validate(resellerSql), true);

            const productSql = llmService._generateFallbackSQL('What are the top 5 best-selling products by quantity?');
            assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(productSql));
            assert.ok(/\bSUM\s*\(\s*f\.OrderQuantity\s*\)/i.test(productSql));
            assert.strictEqual(sqlValidator.validate(productSql), true);

            const citySql = llmService._generateFallbackSQL('Show the top 5 cities with the most registered customers.');
            assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(citySql));
            assert.ok(/\bDimGeography\b/i.test(citySql));
            assert.strictEqual(sqlValidator.validate(citySql), true);
        });

        // 7. SQLValidator rejection of unsafe SQL + end-to-end Gemini 429 fallback success
        await runTest('7. SQLValidator blocks unsafe SQL & Gemini 429 falls back to Top-5 customer query safely', async () => {
            assert.throws(() => sqlValidator.validate('SELECT TOP 5 CustomerKey, EmailAddress FROM DimCustomer'));
            assert.throws(() => sqlValidator.validate('SELECT TOP 5 FirstName FROM DimEmployee'));
            assert.throws(() => sqlValidator.validate('DELETE FROM DimCustomer'));

            schemaService.getSchema = async () => MOCK_SCHEMA;
            sqlServer.connectDB = async () => ({
                request: () => ({
                    query: async () => ({
                        recordset: [
                            { CustomerKey: 12300, FirstName: 'Morgan', LastName: 'Luo', TotalSales: 13295.38 },
                            { CustomerKey: 12131, FirstName: 'Seth', LastName: 'Edwards', TotalSales: 13269.27 }
                        ]
                    })
                })
            });
            llmConfig.geminiApiKey = 'dummy-gemini-key-429';
            llmConfig.geminiMaxRetries = 0;
            axios.post = async () => {
                const err = new Error('Quota exceeded');
                err.response = { status: 429, data: { error: { message: 'Quota exceeded' } } };
                throw err;
            };

            const res = await textToSQLService.processQuestion('What are the top 5 customers by total sales?');
            assert.strictEqual(res.success, true);
            assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(res.sql));
            assert.strictEqual(res.data.length, 2);
        });
    } finally {
        schemaService.getSchema = origGetSchema;
        sqlServer.connectDB = origConnectDB;
        whatsappService.sendTextMessage = origSendText;
        whatsappService.sendImageMessage = origSendImage;
        chartService.generateChartPNG = origGeneratePNG;
        axios.post = origAxiosPost;
        llmConfig.geminiApiKey = origGeminiKey;
        llmConfig.geminiMaxRetries = origGeminiRetries;
        chat2sqlService.processedMessages.clear();
    }

    console.log('\n------------------------------------------------------------');
    console.log(`📊 TOP-N CUSTOMERS REGRESSION SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log('------------------------------------------------------------\n');
    process.exit(failed > 0 ? 1 : 0);
}

runSuite();

