const assert = require('assert');
const llmService = require('./src/services/llm.service');
const chat2sqlService = require('./src/services/chat2sql.service');
const schemaService = require('./src/services/schema.service');
const sessionService = require('./src/services/session.service');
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
                { name: 'LastName', type: 'nvarchar', nullable: true, isPrimaryKey: false }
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
            name: 'DimSalesTerritory',
            description: 'Sales territory dimension',
            columns: [
                { name: 'SalesTerritoryKey', type: 'int', nullable: false, isPrimaryKey: true },
                { name: 'SalesTerritoryCountry', type: 'nvarchar', nullable: true, isPrimaryKey: false }
            ]
        },
        {
            name: 'FactInternetSales',
            description: 'Internet sales fact',
            columns: [
                { name: 'SalesOrderNumber', type: 'nvarchar', nullable: false, isPrimaryKey: true },
                { name: 'CustomerKey', type: 'int', nullable: false, isPrimaryKey: false },
                { name: 'ProductKey', type: 'int', nullable: false, isPrimaryKey: false },
                { name: 'SalesTerritoryKey', type: 'int', nullable: false, isPrimaryKey: false },
                { name: 'OrderQuantity', type: 'smallint', nullable: false, isPrimaryKey: false },
                { name: 'SalesAmount', type: 'money', nullable: false, isPrimaryKey: false }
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

async function runAllTests() {
    console.log('\n================================================================');
    console.log('🧪 CUSTOMER LISTING, RANKING & INTENT SEPARATION REGRESSION TESTS');
    console.log('================================================================\n');

    const origGetSchema = schemaService.getSchema.bind(schemaService);
    const origConnectDB = sqlServer.connectDB;
    const origGenerateSQL = llmService.generateSQL.bind(llmService);
    const origSendText = whatsappService.sendTextMessage.bind(whatsappService);
    const origSendImage = whatsappService.sendImageMessage.bind(whatsappService);
    const origGeneratePNG = chartService.generateChartPNG.bind(chartService);

    try {
        // 1. Simple customer listing (FR & EN)
        await runTest('1. Customer listing ("Affiche les 5 premiers clients." / "Show the first 5 customers.")', async () => {
            for (const q of ['Affiche les 5 premiers clients.', 'Show the first 5 customers.']) {
                const sql = llmService._generateFallbackSQL(q);
                assert.strictEqual(sqlValidator.validate(sql), true);
                assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(sql), `Expected TOP 5: ${sql}`);
                assert.ok(/\bFROM\s+DimCustomer\b/i.test(sql), `Expected DimCustomer: ${sql}`);
                assert.ok(/\bCustomerKey\b/i.test(sql) && /\bFirstName\b/i.test(sql) && /\bLastName\b/i.test(sql));
                assert.ok(!/FactInternetSales|SUM\(|SalesAmount|DimProduct/i.test(sql), 'Must not rank by sales or query products');

                const chart = chat2sqlService._getChartData(q, [
                    { CustomerKey: 11000, FirstName: 'Jon', LastName: 'Yang' },
                    { CustomerKey: 11001, FirstName: 'Eugene', LastName: 'Huang' }
                ]);
                assert.strictEqual(chart, null, 'Simple ID/Name customer listing must not produce a numeric chart');
            }
        });

        // 2. Top 5 customers by sales (FR & EN)
        await runTest('2. Top 5 customers by sales (FR & EN) generates Customer + TotalSales, never products', async () => {
            for (const q of [
                'Affiche les 5 clients qui ont généré le plus de ventes.',
                'What are the top 5 customers by total sales?'
            ]) {
                const sql = llmService._generateFallbackSQL(q);
                assert.strictEqual(sqlValidator.validate(sql), true);
                assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(sql));
                assert.ok(/\bFROM\s+FactInternetSales\b/i.test(sql));
                assert.ok(/\bJOIN\s+DimCustomer\b/i.test(sql));
                assert.ok(!/\bDimProduct\b/i.test(sql), `Must NOT query DimProduct for: ${q}`);
                assert.ok(/\bGROUP\s+BY\s+c\.CustomerKey,\s*c\.FirstName,\s*c\.LastName\b/i.test(sql));
                assert.ok(/\bSUM\s*\(\s*f\.SalesAmount\s*\)\s+AS\s+TotalSales\b/i.test(sql));
                assert.ok(/\bORDER\s+BY\s+TotalSales\s+DESC\b/i.test(sql));

                const chart = chat2sqlService._getChartData(q, [
                    { CustomerKey: 12301, FirstName: 'Nichole', LastName: 'Nara', TotalSales: 13295.38 },
                    { CustomerKey: 12131, FirstName: 'Kaitlyn', LastName: 'Henderson', TotalSales: 13294.27 }
                ]);
                assert.ok(chart);
                assert.strictEqual(chart.type, 'bar');
                assert.deepStrictEqual(chart.labels, ['Nichole Nara', 'Kaitlyn Henderson']);
                assert.strictEqual(chart.xAxisLabel, 'Client');
                assert.strictEqual(chart.yAxisLabel, 'Chiffre d’affaires');
            }
        });

        // 3. Top 5 customers by orders (FR & EN)
        await runTest('3. Top 5 customers by orders (FR & EN) generates Customer + OrderCount', async () => {
            for (const q of [
                'Affiche les 5 clients ayant le plus de commandes.',
                'Top 5 customers by number of orders.'
            ]) {
                const sql = llmService._generateFallbackSQL(q);
                assert.strictEqual(sqlValidator.validate(sql), true);
                assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(sql));
                assert.ok(/\bJOIN\s+DimCustomer\b/i.test(sql));
                assert.ok(/\bCOUNT\s*\(\s*DISTINCT\s+f\.SalesOrderNumber\s*\)\s+AS\s+OrderCount\b/i.test(sql));
                assert.ok(/\bORDER\s+BY\s+OrderCount\s+DESC\b/i.test(sql));
                assert.ok(!/\bSUM\s*\(\s*f\.SalesAmount\s*\)/i.test(sql));

                const chart = chat2sqlService._getChartData(q, [
                    { CustomerKey: 11091, FirstName: 'Dalton', LastName: 'Perez', OrderCount: 28 },
                    { CustomerKey: 11176, FirstName: 'Mason', LastName: 'Roberts', OrderCount: 27 }
                ]);
                assert.ok(chart);
                assert.deepStrictEqual(chart.labels, ['Dalton Perez', 'Mason Roberts']);
                assert.strictEqual(chart.xAxisLabel, 'Client');
                assert.strictEqual(chart.yAxisLabel, 'Nombre de commandes');
            }
        });

        // 4. Top 5 products by quantity (FR & EN)
        await runTest('4. Top 5 products by quantity (FR & EN) generates Product + TotalQuantity', async () => {
            for (const q of [
                'Quels sont les 5 produits les plus vendus en quantité ?',
                'What are the top 5 best-selling products by quantity?'
            ]) {
                const sql = llmService._generateFallbackSQL(q);
                assert.strictEqual(sqlValidator.validate(sql), true);
                assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(sql));
                assert.ok(/\bJOIN\s+DimProduct\b/i.test(sql));
                assert.ok(/\bSUM\s*\(\s*f\.OrderQuantity\s*\)\s+AS\s+TotalQuantity\b/i.test(sql));
                assert.ok(!/\bDimCustomer\b/i.test(sql));

                const chart = chat2sqlService._getChartData(q, [
                    { ProductName: 'AWC Logo Cap', TotalQuantity: 2190 },
                    { ProductName: 'Water Bottle - 30 oz.', TotalQuantity: 4244 }
                ]);
                assert.ok(chart);
                assert.strictEqual(chart.xAxisLabel, 'Produit');
                assert.strictEqual(chart.yAxisLabel, 'Quantité vendue');
            }
        });

        // 5. Top 5 products by revenue (FR & EN)
        await runTest('5. Top 5 products by revenue (FR & EN) generates Product + TotalSales', async () => {
            for (const q of [
                'Quels sont les 5 produits qui génèrent le plus de chiffre d\'affaires ?',
                'Top 5 products by revenue.'
            ]) {
                const sql = llmService._generateFallbackSQL(q);
                assert.strictEqual(sqlValidator.validate(sql), true);
                assert.ok(/\bSELECT\s+TOP\s+5\b/i.test(sql));
                assert.ok(/\bJOIN\s+DimProduct\b/i.test(sql));
                assert.ok(/\bSUM\s*\(\s*f\.SalesAmount\s*\)\s+AS\s+TotalSales\b/i.test(sql));
                assert.ok(!/\bDimCustomer\b/i.test(sql));

                const chart = chat2sqlService._getChartData(q, [
                    { ProductName: 'Mountain-200 Black, 46', TotalSales: 1373469.55 },
                    { ProductName: 'Mountain-200 Black, 42', TotalSales: 1363142.09 }
                ]);
                assert.ok(chart);
                assert.strictEqual(chart.xAxisLabel, 'Produit');
                assert.strictEqual(chart.yAxisLabel, 'Chiffre d’affaires');
            }
        });

        // 6. Total revenue by country (FR & EN)
        await runTest('6. Total revenue by country (FR & EN) generates Country + TotalSales', async () => {
            for (const q of [
                'Show total sales revenue by country',
                'Quel est le chiffre d\'affaires par pays ?'
            ]) {
                const sql = llmService._generateFallbackSQL(q);
                assert.strictEqual(sqlValidator.validate(sql), true);
                assert.ok(/\bJOIN\s+DimSalesTerritory\b/i.test(sql));
                assert.ok(/\bSalesTerritoryCountry\s+AS\s+CountryName\b/i.test(sql));
                assert.ok(/\bSUM\s*\(\s*f\.SalesAmount\s*\)\s+AS\s+TotalSales\b/i.test(sql));

                const chart = chat2sqlService._getChartData(q, [
                    { CountryName: 'United States', TotalSales: 9389789.51 },
                    { CountryName: 'Australia', TotalSales: 9061000.58 }
                ]);
                assert.ok(chart);
                assert.strictEqual(chart.xAxisLabel, 'Pays');
                assert.strictEqual(chart.yAxisLabel, 'Chiffre d’affaires');
            }
        });

        // 7. Session context isolation: prior product ranking does NOT pollute subsequent customer/country queries
        await runTest('7. Prior product ranking in session history does not hijack subsequent customer or country queries', async () => {
            sessionService.sessions.clear();
            chat2sqlService.processedMessages.clear();

            const sender = '33655443322';
            const capturedCharts = [];
            const capturedTexts = [];

            schemaService.getSchema = async () => MOCK_SCHEMA;
            llmService.generateSQL = async (sys, q, ctx) => llmService._generateFallbackSQL(q, ctx);
            sqlServer.connectDB = async () => ({
                request: () => ({
                    query: async (sql) => {
                        if (/DimProduct/i.test(sql)) {
                            return {
                                recordset: [
                                    { ProductName: 'Water Bottle - 30 oz.', TotalQuantity: 4244 },
                                    { ProductName: 'AWC Logo Cap', TotalQuantity: 2190 }
                                ]
                            };
                        }
                        if (/DimCustomer/i.test(sql) && /TotalSales/i.test(sql)) {
                            return {
                                recordset: [
                                    { CustomerKey: 12301, FirstName: 'Nichole', LastName: 'Nara', TotalSales: 13295.38 },
                                    { CustomerKey: 12131, FirstName: 'Kaitlyn', LastName: 'Henderson', TotalSales: 13294.27 }
                                ]
                            };
                        }
                        if (/DimCustomer/i.test(sql)) {
                            return {
                                recordset: [
                                    { CustomerKey: 11000, FirstName: 'Jon', LastName: 'Yang' },
                                    { CustomerKey: 11001, FirstName: 'Eugene', LastName: 'Huang' }
                                ]
                            };
                        }
                        return {
                            recordset: [
                                { CountryName: 'United States', TotalSales: 9389789.51 },
                                { CountryName: 'Australia', TotalSales: 9061000.58 }
                            ]
                        };
                    }
                })
            });
            whatsappService.sendTextMessage = async (to, text) => {
                capturedTexts.push(text);
                return { success: true, messages: [{ id: 'wamid.ok' }] };
            };
            whatsappService.sendImageMessage = async (to, path, caption) => {
                capturedCharts.push({ path, caption });
                return { success: true, messages: [{ id: 'wamid.img' }] };
            };
            chartService.generateChartPNG = async (chartData) => {
                capturedCharts.push({ chartData });
                return 'src/logs/mock.png';
            };

            // Turn 1: Product ranking
            await chat2sqlService.handleIncomingMessage({
                id: 'msg_sep_1',
                from: sender,
                type: 'text',
                text: { body: 'Quels sont les 5 produits les plus vendus en quantité ?' }
            });
            // Turn 2: Customer sales ranking (must NOT become products!)
            await chat2sqlService.handleIncomingMessage({
                id: 'msg_sep_2',
                from: sender,
                type: 'text',
                text: { body: 'Affiche les 5 clients qui ont généré le plus de ventes.' }
            });
            // Turn 3: Simple customer listing (must NOT produce sales ranking or chart!)
            await chat2sqlService.handleIncomingMessage({
                id: 'msg_sep_3',
                from: sender,
                type: 'text',
                text: { body: 'Affiche les 5 premiers clients.' }
            });
            // Turn 4: Country revenue (must NOT become customers or products!)
            await chat2sqlService.handleIncomingMessage({
                id: 'msg_sep_4',
                from: sender,
                type: 'text',
                text: { body: 'Show total sales revenue by country' }
            });

            assert.strictEqual(capturedTexts.length, 4);
            assert.ok(capturedTexts[1].includes('Nichole') && !capturedTexts[1].includes('Water Bottle'));
            assert.ok(capturedTexts[2].includes('Jon') && !capturedTexts[2].includes('TotalSales'));
            assert.ok(capturedTexts[3].includes('United States') && !capturedTexts[3].includes('Nichole'));

            // Chart generated for Turn 1 (products), Turn 2 (customers sales), Turn 4 (country), NOT Turn 3 (customer list)
            const chartPayloads = capturedCharts.filter(c => c.chartData).map(c => c.chartData);
            assert.strictEqual(chartPayloads.length, 3);
            assert.strictEqual(chartPayloads[0].xAxisLabel, 'Produit');
            assert.strictEqual(chartPayloads[1].xAxisLabel, 'Client');
            assert.strictEqual(chartPayloads[1].yAxisLabel, 'Chiffre d’affaires');
            assert.deepStrictEqual(chartPayloads[1].labels, ['Nichole Nara', 'Kaitlyn Henderson']);
            assert.strictEqual(chartPayloads[2].xAxisLabel, 'Pays');
        });
    } finally {
        schemaService.getSchema = origGetSchema;
        sqlServer.connectDB = origConnectDB;
        llmService.generateSQL = origGenerateSQL;
        whatsappService.sendTextMessage = origSendText;
        whatsappService.sendImageMessage = origSendImage;
        chartService.generateChartPNG = origGeneratePNG;
        sessionService.sessions.clear();
        chat2sqlService.processedMessages.clear();
    }

    console.log('\n----------------------------------------------------------------');
    console.log(`📊 INTENT SEPARATION SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log('----------------------------------------------------------------\n');
    process.exit(failed > 0 ? 1 : 0);
}

runAllTests();

