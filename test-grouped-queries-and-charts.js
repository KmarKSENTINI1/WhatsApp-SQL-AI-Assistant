const assert = require('assert');
const fs = require('fs');
const path = require('path');
const axios = require('axios');

const llmConfig = require('./src/config/llm');
const whatsappConfig = require('./src/config/whatsapp');
const llmService = require('./src/services/llm.service');
const promptService = require('./src/services/prompt.service');
const sqlValidator = require('./src/utils/sql-validator');
const sqlService = require('./src/services/sql.service');
const textToSQLService = require('./src/services/text-to-sql.service');
const schemaService = require('./src/services/schema.service');
const resultFormatterService = require('./src/services/result-formatter.service');
const chartService = require('./src/services/chart.service');
const whatsappService = require('./src/services/whatsapp.service');
const chat2sqlService = require('./src/services/chat2sql.service');

const SAMPLE_SCHEMA = {
    tables: [
        {
            name: 'DimCustomer',
            columns: [
                { name: 'CustomerKey', type: 'int', nullable: false, primaryKey: true },
                { name: 'FirstName', type: 'nvarchar', nullable: true, primaryKey: false },
                { name: 'LastName', type: 'nvarchar', nullable: true, primaryKey: false }
            ]
        },
        {
            name: 'DimSalesTerritory',
            columns: [
                { name: 'SalesTerritoryKey', type: 'int', nullable: false, primaryKey: true },
                { name: 'SalesTerritoryRegion', type: 'nvarchar', nullable: false, primaryKey: false },
                { name: 'SalesTerritoryCountry', type: 'nvarchar', nullable: false, primaryKey: false },
                { name: 'SalesTerritoryGroup', type: 'nvarchar', nullable: true, primaryKey: false }
            ]
        },
        {
            name: 'DimProduct',
            columns: [
                { name: 'ProductKey', type: 'int', nullable: false, primaryKey: true },
                { name: 'ProductSubcategoryKey', type: 'int', nullable: true, primaryKey: false },
                { name: 'EnglishProductName', type: 'nvarchar', nullable: false, primaryKey: false }
            ]
        },
        {
            name: 'DimProductSubcategory',
            columns: [
                { name: 'ProductSubcategoryKey', type: 'int', nullable: false, primaryKey: true },
                { name: 'ProductCategoryKey', type: 'int', nullable: true, primaryKey: false }
            ]
        },
        {
            name: 'DimProductCategory',
            columns: [
                { name: 'ProductCategoryKey', type: 'int', nullable: false, primaryKey: true },
                { name: 'EnglishProductCategoryName', type: 'nvarchar', nullable: false, primaryKey: false }
            ]
        },
        {
            name: 'DimDate',
            columns: [
                { name: 'DateKey', type: 'int', nullable: false, primaryKey: true },
                { name: 'CalendarYear', type: 'smallint', nullable: false, primaryKey: false }
            ]
        },
        {
            name: 'FactInternetSales',
            columns: [
                { name: 'ProductKey', type: 'int', nullable: false, primaryKey: false },
                { name: 'OrderDateKey', type: 'int', nullable: false, primaryKey: false },
                { name: 'CustomerKey', type: 'int', nullable: false, primaryKey: false },
                { name: 'SalesTerritoryKey', type: 'int', nullable: false, primaryKey: false },
                { name: 'OrderQuantity', type: 'smallint', nullable: false, primaryKey: false },
                { name: 'SalesAmount', type: 'money', nullable: false, primaryKey: false }
            ]
        }
    ],
    relationships: [
        { fromTable: 'FactInternetSales', fromColumn: 'CustomerKey', toTable: 'DimCustomer', toColumn: 'CustomerKey' },
        { fromTable: 'FactInternetSales', fromColumn: 'SalesTerritoryKey', toTable: 'DimSalesTerritory', toColumn: 'SalesTerritoryKey' },
        { fromTable: 'FactInternetSales', fromColumn: 'ProductKey', toTable: 'DimProduct', toColumn: 'ProductKey' },
        { fromTable: 'FactInternetSales', fromColumn: 'OrderDateKey', toTable: 'DimDate', toColumn: 'DateKey' },
        { fromTable: 'DimProduct', fromColumn: 'ProductSubcategoryKey', toTable: 'DimProductSubcategory', toColumn: 'ProductSubcategoryKey' },
        { fromTable: 'DimProductSubcategory', fromColumn: 'ProductCategoryKey', toTable: 'DimProductCategory', toColumn: 'ProductCategoryKey' }
    ]
};

async function runRegressionTests() {
    console.log('================================================================');
    console.log('🧪 RUNNING REGRESSION TESTS: GROUPED QUERIES, LLM, CHARTS, WA');
    console.log('================================================================\n');

    let passed = 0;
    let failed = 0;
    const generatedTempFiles = [];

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

    // 1. Prompt rules include territory, country, and DimSalesTerritory join guidance
    await test('Prompt service includes grouped territory & country rules', async () => {
        const prompt = promptService.buildSystemPrompt(SAMPLE_SCHEMA);
        assert(prompt.includes('par territoire'), 'Prompt should mention par territoire');
        assert(prompt.includes('by territory'), 'Prompt should mention by territory');
        assert(prompt.includes('DimSalesTerritory.SalesTerritoryRegion'), 'Prompt should guide territory column');
        assert(prompt.includes('DimSalesTerritory.SalesTerritoryCountry'), 'Prompt should guide country column');
        assert(prompt.includes('DimEmployee'), 'Prompt should warn against disabled DimEmployee');
    });

    // 2. Fallback SQL cases (7 core scenarios + main French bug case)
    await test('Fallback: Total number of customers -> global COUNT(*)', async () => {
        for (const q of [
            'Total number of customers',
            'How many customers are registered in the database?',
            'Quel est le nombre total de clients ?'
        ]) {
            const sql = llmService._generateFallbackSQL(q);
            sqlValidator.validate(sql);
            assert(/SELECT\s+COUNT\(\*\)\s+AS\s+TotalCustomers\s+FROM\s+DimCustomer/i.test(sql), `Unexpected SQL for "${q}": ${sql}`);
            assert(!/GROUP\s+BY/i.test(sql), `Global query should not have GROUP BY: ${sql}`);
        }
    });

    await test('Fallback: Number of customers per territory (French & English) -> grouped COUNT + ORDER BY DESC', async () => {
        for (const q of [
            'Donne-moi le nombre de clients par territoire, classé du plus élevé au plus faible.',
            'Number of customers per territory',
            'How many customers are registered in each territory?',
            'Give me the number of customers per territory, sorted from highest to lowest.'
        ]) {
            const sql = llmService._generateFallbackSQL(q);
            sqlValidator.validate(sql);
            assert(/DimSalesTerritory/i.test(sql), `Expected DimSalesTerritory in SQL for "${q}": ${sql}`);
            assert(/SalesTerritoryRegion/i.test(sql), `Expected SalesTerritoryRegion in SQL for "${q}": ${sql}`);
            assert(/COUNT\(DISTINCT\s+f\.CustomerKey\)/i.test(sql), `Expected COUNT(DISTINCT f.CustomerKey) for "${q}": ${sql}`);
            assert(/GROUP\s+BY\s+t\.SalesTerritoryRegion/i.test(sql), `Expected GROUP BY for "${q}": ${sql}`);
            assert(/ORDER\s+BY\s+CustomerCount\s+DESC/i.test(sql), `Expected ORDER BY DESC for "${q}": ${sql}`);
        }
    });

    await test('Fallback: Number of customers per country -> grouped COUNT by SalesTerritoryCountry', async () => {
        for (const q of [
            'Number of customers per country',
            'Donne-moi le nombre de clients par pays'
        ]) {
            const sql = llmService._generateFallbackSQL(q);
            sqlValidator.validate(sql);
            assert(/SalesTerritoryCountry/i.test(sql), `Expected SalesTerritoryCountry: ${sql}`);
            assert(/GROUP\s+BY\s+t\.SalesTerritoryCountry/i.test(sql), `Expected GROUP BY country: ${sql}`);
            assert(/ORDER\s+BY\s+CustomerCount\s+DESC/i.test(sql), `Expected ORDER BY DESC: ${sql}`);
        }
    });

    await test('Fallback: Revenue per product category -> grouped SUM', async () => {
        for (const q of ['Revenue per product category', 'Quelles sont les ventes par catégorie de produit ?']) {
            const sql = llmService._generateFallbackSQL(q);
            sqlValidator.validate(sql);
            assert(/DimProductCategory/i.test(sql), `Expected DimProductCategory: ${sql}`);
            assert(/SUM\(f\.SalesAmount\)/i.test(sql), `Expected SUM(f.SalesAmount): ${sql}`);
            assert(/GROUP\s+BY\s+c\.EnglishProductCategoryName/i.test(sql), `Expected GROUP BY category: ${sql}`);
        }
    });

    await test('Fallback: Top 5 best-selling products -> grouped SUM with TOP 5', async () => {
        for (const q of ['Top 5 best-selling products', 'Quels sont les 5 produits les plus vendus ?']) {
            const sql = llmService._generateFallbackSQL(q);
            sqlValidator.validate(sql);
            assert(/SELECT\s+TOP\s+5/i.test(sql), `Expected TOP 5: ${sql}`);
            assert(/SUM\(f\.OrderQuantity\)/i.test(sql), `Expected SUM(f.OrderQuantity): ${sql}`);
            assert(/GROUP\s+BY\s+p\.EnglishProductName/i.test(sql), `Expected GROUP BY product: ${sql}`);
            assert(/ORDER\s+BY\s+TotalQuantity\s+DESC/i.test(sql), `Expected ORDER BY DESC: ${sql}`);
        }
    });

    await test('Fallback: Revenue per year -> grouped SUM ordered by year ASC', async () => {
        for (const q of ['Revenue per year', "Quel est le chiffre d'affaires par année ?"]) {
            const sql = llmService._generateFallbackSQL(q);
            sqlValidator.validate(sql);
            assert(/d\.CalendarYear/i.test(sql), `Expected CalendarYear: ${sql}`);
            assert(/SUM\(f\.SalesAmount\)/i.test(sql), `Expected SUM(f.SalesAmount): ${sql}`);
            assert(/GROUP\s+BY\s+d\.CalendarYear/i.test(sql), `Expected GROUP BY CalendarYear: ${sql}`);
            assert(/ORDER\s+BY\s+SalesYear\s+ASC/i.test(sql), `Expected ORDER BY ASC: ${sql}`);
        }
    });

    await test('Fallback: Total sales revenue -> one global SUM without GROUP BY', async () => {
        for (const q of ['Total sales revenue', "Quel est le chiffre d'affaires total ?"]) {
            const sql = llmService._generateFallbackSQL(q);
            sqlValidator.validate(sql);
            assert(/SELECT\s+SUM\(SalesAmount\)\s+AS\s+TotalSales\s+FROM\s+FactInternetSales/i.test(sql), `Expected global SUM: ${sql}`);
            assert(!/GROUP\s+BY/i.test(sql), `Global revenue should not have GROUP BY: ${sql}`);
        }
    });

    await test('Fallback: Unrecognized grouped customer query does not silently return global count', async () => {
        const sql = llmService._generateFallbackSQL('Nombre de clients par profession');
        assert.strictEqual(sql, 'CANNOT_ANSWER');
    });

    // 3. LLM Gemini behaviors (mocked axios.post)
    await test('LLM Gemini success returns cleaned SQL without falling back', async () => {
        const origPost = axios.post;
        const origKey = llmConfig.geminiApiKey;
        try {
            llmConfig.geminiApiKey = 'dummy-test-key';
            let callCount = 0;
            axios.post = async () => {
                callCount++;
                return {
                    data: {
                        candidates: [{
                            content: {
                                parts: [{
                                    text: '```sql\nSELECT t.SalesTerritoryRegion AS TerritoryName, COUNT(DISTINCT f.CustomerKey) AS CustomerCount FROM FactInternetSales f JOIN DimSalesTerritory t ON f.SalesTerritoryKey = t.SalesTerritoryKey GROUP BY t.SalesTerritoryRegion ORDER BY CustomerCount DESC;\n```'
                                }]
                            }
                        }]
                    }
                };
            };

            const sql = await llmService.generateSQL('SYSTEM', 'Donne-moi le nombre de clients par territoire');
            assert.strictEqual(callCount, 1);
            assert(/GROUP BY t\.SalesTerritoryRegion/i.test(sql));
            sqlValidator.validate(sql);
        } finally {
            axios.post = origPost;
            llmConfig.geminiApiKey = origKey;
        }
    });

    await test('LLM Gemini timeout triggers immediate fallback without wasteful retries', async () => {
        const origPost = axios.post;
        const origKey = llmConfig.geminiApiKey;
        try {
            llmConfig.geminiApiKey = 'dummy-test-key';
            let callCount = 0;
            axios.post = async () => {
                callCount++;
                const err = new Error('timeout of 15000ms exceeded');
                err.code = 'ECONNABORTED';
                throw err;
            };

            const sql = await llmService.generateSQL('SYSTEM', 'Donne-moi le nombre de clients par territoire, classé du plus élevé au plus faible.');
            assert.strictEqual(callCount, 1, 'Timeout must not retry');
            assert(/GROUP BY t\.SalesTerritoryRegion/i.test(sql));
            assert(/ORDER BY CustomerCount DESC/i.test(sql));
        } finally {
            axios.post = origPost;
            llmConfig.geminiApiKey = origKey;
        }
    });

    await test('LLM Gemini 429 rate-limit retries boundedly then falls back cleanly', async () => {
        const origPost = axios.post;
        const origKey = llmConfig.geminiApiKey;
        const origRetries = llmConfig.geminiMaxRetries;
        try {
            llmConfig.geminiApiKey = 'dummy-test-key';
            llmConfig.geminiMaxRetries = 1;
            let callCount = 0;
            axios.post = async () => {
                callCount++;
                const err = new Error('Request failed with status code 429');
                err.response = { status: 429, data: { error: { message: 'Resource exhausted' } } };
                throw err;
            };

            const sql = await llmService.generateSQL('SYSTEM', 'Revenue per product category');
            assert.strictEqual(callCount, 2, 'Should attempt once + 1 retry on 429');
            assert(/GROUP BY c\.EnglishProductCategoryName/i.test(sql));
        } finally {
            axios.post = origPost;
            llmConfig.geminiApiKey = origKey;
            llmConfig.geminiMaxRetries = origRetries;
        }
    });

    // 4. SQL Validation security tests
    await test('SQL Validator enforces read-only rules on grouped and dangerous queries', async () => {
        assert.strictEqual(sqlValidator.validate('SELECT t.SalesTerritoryRegion, COUNT(DISTINCT f.CustomerKey) AS Cnt FROM FactInternetSales f JOIN DimSalesTerritory t ON f.SalesTerritoryKey = t.SalesTerritoryKey GROUP BY t.SalesTerritoryRegion;'), true);
        assert.throws(() => sqlValidator.validate('DELETE FROM DimCustomer;'), /Only read-only SELECT/);
        assert.throws(() => sqlValidator.validate('SELECT * INTO Tmp FROM DimCustomer;'), /INTO/);
        assert.throws(() => sqlValidator.validate('SELECT 1; DROP TABLE DimCustomer;'), /Multiple SQL statements/);
    });

    // 5. Multiple-row result formatting
    await test('Result formatter preserves all rows and dimensions for grouped territory counts', async () => {
        const rows = [
            { TerritoryName: 'Southwest', CustomerCount: 4450 },
            { TerritoryName: 'Australia', CustomerCount: 3591 },
            { TerritoryName: 'Northwest', CustomerCount: 3341 }
        ];
        const formatted = resultFormatterService.formatResult(rows, {
            question: 'Donne-moi le nombre de clients par territoire, classé du plus élevé au plus faible.'
        });
        assert(formatted.includes('Southwest') && formatted.includes('4,450'));
        assert(formatted.includes('Australia') && formatted.includes('3,591'));
        assert(formatted.includes('Northwest') && formatted.includes('3,341'));
    });

    // 6. Dynamic Chart data extraction (no hardcoded column names)
    await test('Chart extraction supports territory, country, category, product, year, and arbitrary columns', async () => {
        const terrChart = chat2sqlService._getChartData(
            'Donne-moi le nombre de clients par territoire, classé du plus élevé au plus faible.',
            [
                { TerritoryName: 'Southwest', CustomerCount: 4450 },
                { TerritoryName: 'Australia', CustomerCount: 3591 }
            ]
        );
        assert(terrChart, 'Territory rows should produce chart data');
        assert.strictEqual(terrChart.type, 'bar');
        assert.deepStrictEqual(terrChart.labels, ['Southwest', 'Australia']);
        assert.deepStrictEqual(terrChart.data, [4450, 3591]);

        const countryChart = chat2sqlService._getChartData(
            'Number of customers per country',
            [
                { CountryName: 'United States', CustomerCount: 7819 },
                { CountryName: 'Australia', CustomerCount: 3591 }
            ]
        );
        assert(countryChart);
        assert.strictEqual(countryChart.type, 'bar');
        assert.deepStrictEqual(countryChart.labels, ['United States', 'Australia']);
        assert.deepStrictEqual(countryChart.data, [7819, 3591]);

        const yearChart = chat2sqlService._getChartData(
            'Revenue per year',
            [
                { SalesYear: 2011, TotalSales: 7075525.93 },
                { SalesYear: 2012, TotalSales: 5842485.20 }
            ]
        );
        assert(yearChart);
        assert.strictEqual(yearChart.type, 'line');
        assert.deepStrictEqual(yearChart.labels, ['2011', '2012']);

        const customColChart = chat2sqlService._getChartData(
            'Breakdown by segment',
            [
                { SegmentLabel: 'Enterprise', MetricValue: 120 },
                { SegmentLabel: 'Consumer', MetricValue: 340 }
            ]
        );
        assert(customColChart, 'Should dynamically support arbitrary dimension and measure names');
        assert.strictEqual(customColChart.type, 'bar');
        assert.deepStrictEqual(customColChart.labels, ['Enterprise', 'Consumer']);
        assert.deepStrictEqual(customColChart.data, [120, 340]);

        const globalChart = chat2sqlService._getChartData(
            'Total number of customers',
            [{ TotalCustomers: 18484 }]
        );
        assert.strictEqual(globalChart, null, 'Global single-row result must not generate a chart');
    });

    // 7. Chart PNG generation (mocked QuickChart HTTP response)
    await test('Chart generation encodes chartConfig cleanly without hardcoded 18M yAxis limit and saves PNG', async () => {
        const origGet = axios.get;
        try {
            let capturedUrl = '';
            axios.get = async (url) => {
                capturedUrl = url;
                return { data: Buffer.from('89504e470d0a1a0a', 'hex') };
            };

            const filePath = await chartService.generateChartPNG(
                {
                    title: 'Clients par territoire',
                    type: 'bar',
                    labels: ['Southwest', 'Australia'],
                    data: [4450, 3591],
                    datasetLabel: 'Nombre de clients',
                    xAxisLabel: 'Territoire',
                    yAxisLabel: 'Nombre de clients'
                },
                `test-chart-${Date.now()}.png`
            );
            generatedTempFiles.push(filePath);

            assert(fs.existsSync(filePath), 'PNG file should be written');
            assert(!capturedUrl.includes('18000000'), 'Should not hardcode 18M y-axis limit');
        } finally {
            axios.get = origGet;
        }
    });

    // 8. WhatsApp text & image delivery (mocked axios, no real messages sent)
    await test('WhatsApp text and image delivery distinguish success vs failure accurately', async () => {
        const origPost = axios.post;
        const origToken = whatsappConfig.accessToken;
        const origPhone = whatsappConfig.phoneNumberId;

        const tmpImg = path.join(__dirname, 'src', 'logs', `test-wa-${Date.now()}.png`);
        fs.mkdirSync(path.dirname(tmpImg), { recursive: true });
        fs.writeFileSync(tmpImg, Buffer.from('89504e470d0a1a0a', 'hex'));
        generatedTempFiles.push(tmpImg);

        try {
            whatsappConfig.accessToken = 'mock-wa-token';
            whatsappConfig.phoneNumberId = '1234567890';

            // Success text
            axios.post = async () => ({ data: { messages: [{ id: 'wamid.text.ok' }] } });
            const textOk = await whatsappService.sendTextMessage('33600000000', 'Hello');
            assert.strictEqual(textOk.success, true);

            // Failed text (must NOT report success)
            axios.post = async () => {
                const err = new Error('Invalid OAuth access token');
                err.response = { status: 401, data: { error: { message: 'Invalid OAuth access token' } } };
                throw err;
            };
            const textFail = await whatsappService.sendTextMessage('33600000000', 'Hello');
            assert.strictEqual(textFail.success, false);
            assert(textFail.error && textFail.error.includes('Invalid OAuth access token'));

            // Success image (upload + send)
            let step = 0;
            axios.post = async () => {
                step++;
                if (step === 1) return { data: { id: 'media_123' } };
                return { data: { messages: [{ id: 'wamid.img.ok' }] } };
            };
            const imgOk = await whatsappService.sendImageMessage('33600000000', tmpImg, 'Graphique');
            assert.strictEqual(imgOk.success, true);
            assert.strictEqual(step, 2);
        } finally {
            axios.post = origPost;
            whatsappConfig.accessToken = origToken;
            whatsappConfig.phoneNumberId = origPhone;
        }
    });

    // 9. End-to-end orchestration via chat2sqlService.handleIncomingMessage (mocked DB/chart/WA)
    await test('End-to-end orchestration: grouped territory query sends text + bar chart; global count sends text only', async () => {
        const origGetSchema = schemaService.getSchema;
        const origExec = sqlService.executeQuery;
        const origGenChart = chartService.generateChartPNG;
        const origSendText = whatsappService.sendTextMessage;
        const origSendImg = whatsappService.sendImageMessage;
        const origGeminiKey = llmConfig.geminiApiKey;

        const sentTexts = [];
        const sentImages = [];

        try {
            llmConfig.geminiApiKey = ''; // Force local fallback deterministically
            schemaService.getSchema = async () => SAMPLE_SCHEMA;
            sqlService.executeQuery = async (sql) => {
                if (/GROUP BY t\.SalesTerritoryRegion/i.test(sql)) {
                    return [
                        { TerritoryName: 'Southwest', CustomerCount: 4450 },
                        { TerritoryName: 'Australia', CustomerCount: 3591 },
                        { TerritoryName: 'Northwest', CustomerCount: 3341 }
                    ];
                }
                return [{ TotalCustomers: 18484 }];
            };
            chartService.generateChartPNG = async (chartData) => {
                assert.strictEqual(chartData.type, 'bar');
                assert.deepStrictEqual(chartData.labels, ['Southwest', 'Australia', 'Northwest']);
                assert.deepStrictEqual(chartData.data, [4450, 3591, 3341]);
                return 'src/logs/mock-chart.png';
            };
            whatsappService.sendTextMessage = async (to, text) => {
                sentTexts.push({ to, text });
                return { success: true, messages: [{ id: `wamid.t.${sentTexts.length}` }] };
            };
            whatsappService.sendImageMessage = async (to, imgPath, caption) => {
                sentImages.push({ to, imgPath, caption });
                return { success: true, messages: [{ id: `wamid.i.${sentImages.length}` }] };
            };

            // Grouped territory message
            await chat2sqlService.handleIncomingMessage({
                id: `test_msg_grouped_${Date.now()}`,
                from: '33600000001',
                type: 'text',
                text: { body: 'Donne-moi le nombre de clients par territoire, classé du plus élevé au plus faible.' }
            }, 'Tester');

            assert.strictEqual(sentTexts.length, 1);
            assert(sentTexts[0].text.includes('Southwest') && sentTexts[0].text.includes('4,450'));
            assert.strictEqual(sentImages.length, 1, 'Grouped query must send a chart image');

            // Duplicate message ID must be ignored
            const dupId = `test_msg_dup_${Date.now()}`;
            await chat2sqlService.handleIncomingMessage({
                id: dupId,
                from: '33600000001',
                type: 'text',
                text: { body: 'Total number of customers' }
            }, 'Tester');
            await chat2sqlService.handleIncomingMessage({
                id: dupId,
                from: '33600000001',
                type: 'text',
                text: { body: 'Total number of customers' }
            }, 'Tester');

            assert.strictEqual(sentTexts.length, 2, 'Duplicate message must not produce duplicate response');
            assert(sentTexts[1].text.includes('18,484'));
            assert.strictEqual(sentImages.length, 1, 'Global count must not send a chart');
        } finally {
            schemaService.getSchema = origGetSchema;
            sqlService.executeQuery = origExec;
            chartService.generateChartPNG = origGenChart;
            whatsappService.sendTextMessage = origSendText;
            whatsappService.sendImageMessage = origSendImg;
            llmConfig.geminiApiKey = origGeminiKey;
        }
    });

    // Cleanup temporary test files
    for (const f of generatedTempFiles) {
        try {
            if (fs.existsSync(f)) fs.unlinkSync(f);
        } catch (_) {}
    }

    console.log('\n================================================================');
    console.log(`📊 REGRESSION TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log('================================================================\n');

    if (failed > 0) {
        process.exit(1);
    }
}

runRegressionTests();

