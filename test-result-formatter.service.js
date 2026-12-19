const assert = require('assert');
const resultFormatterService = require('./src/services/result-formatter.service');
const chat2sqlService = require('./src/services/chat2sql.service');
const schemaService = require('./src/services/schema.service');
const llmService = require('./src/services/llm.service');
const sqlServer = require('./src/database/sqlserver');
const whatsappService = require('./src/services/whatsapp.service');
const chartService = require('./src/services/chart.service');

async function runTests() {
    console.log('====================================================');
    console.log('🧪 RUNNING RESULT FORMATTER SERVICE TESTS');
    console.log('====================================================\n');

    let passedCount = 0;

    // --- TEST 1: EMPTY RESULT ---
    console.log('--- TEST 1 — EMPTY RESULT ---');
    const res1 = resultFormatterService.formatResult([]);
    console.log('Output:\n' + res1);
    if (res1.includes('Aucun résultat trouvé')) {
        console.log('✅ TEST 1 PASSED');
        passedCount++;
    } else {
        console.error('❌ TEST 1 FAILED');
    }

    // --- TEST 2: SINGLE VALUE ---
    console.log('\n--- TEST 2 — SINGLE VALUE ---');
    const res2 = resultFormatterService.formatResult(
        [{ TotalSales: 29384729.12 }],
        { question: "Quel est le chiffre d'affaires total ?" }
    );
    console.log('Output:\n' + res2);
    if (res2.includes('29,384,729.12') && res2.includes('chiffre d\'affaires total')) {
        console.log('✅ TEST 2 PASSED');
        passedCount++;
    } else {
        console.error('❌ TEST 2 FAILED');
    }

    // --- TEST 3: MULTIPLE ROWS ---
    console.log('\n--- TEST 3 — MULTIPLE ROWS ---');
    const res3 = resultFormatterService.formatResult(
        [
            { ProductName: "Mountain-200 Black", TotalSales: 123456.78 },
            { ProductName: "Road-150 Red", TotalSales: 98765.32 }
        ],
        { question: "Quels sont les produits les plus vendus ?" }
    );
    console.log('Output:\n' + res3);
    if (res3.includes('Mountain-200 Black') && res3.includes('123,456.78') && res3.includes('98,765.32')) {
        console.log('✅ TEST 3 PASSED');
        passedCount++;
    } else {
        console.error('❌ TEST 3 FAILED');
    }

    // --- TEST 4: CUSTOMER DATA ---
    console.log('\n--- TEST 4 — CUSTOMER DATA ---');
    const res4 = resultFormatterService.formatResult(
        [
            {
                CustomerKey: 1,
                FirstName: "Gina",
                LastName: "Martin",
                EmailAddress: "example@email.com"
            }
        ]
    );
    console.log('Output:\n' + res4);
    if (res4.includes('Gina') && res4.includes('Martin') && res4.includes('example@email.com')) {
        console.log('✅ TEST 4 PASSED');
        passedCount++;
    } else {
        console.error('❌ TEST 4 FAILED');
    }

    // --- TEST 5: NULL VALUES ---
    console.log('\n--- TEST 5 — NULL VALUES ---');
    const res5 = resultFormatterService.formatResult(
        [
            {
                ProductName: null,
                TotalSales: 1000
            }
        ]
    );
    console.log('Output:\n' + res5);
    if (res5.includes('N/A')) {
        console.log('✅ TEST 5 PASSED');
        passedCount++;
    } else {
        console.error('❌ TEST 5 FAILED');
    }

    // --- TEST 6: MANY ROWS (> 20 RECORDS) ---
    console.log('\n--- TEST 6 — MANY ROWS (> 20 RECORDS) ---');
    const manyRecords = Array.from({ length: 25 }, (_, i) => ({
        CustomerName: `Customer ${i + 1}`,
        TotalSales: (i + 1) * 1000
    }));
    const res6 = resultFormatterService.formatResult(manyRecords, { maxRows: 20 });
    console.log('Output:\n' + res6);
    if (res6.includes('Affichage des 20 premiers résultats sur 25') && res6.includes('20. *Customer 20*')) {
        console.log('✅ TEST 6 PASSED');
        passedCount++;
    } else {
        console.error('❌ TEST 6 FAILED');
    }

    // --- TEST 7: LONG MESSAGE TRUNCATION ---
    console.log('\n--- TEST 7 — LONG MESSAGE TRUNCATION ---');
    const longRecords = Array.from({ length: 150 }, (_, i) => ({
        ID: i + 1,
        Description: `This is a very long descriptive text line for record number ${i + 1} designed to exceed maximum character count limits for WhatsApp.`,
        Email: `user_${i + 1}_with_very_long_email_address@somecompanydomain.example.org`
    }));
    const res7 = resultFormatterService.formatResult(longRecords, { maxRows: 200, maxMessageLength: 500 });
    console.log('Output:\n' + res7);
    if (res7.includes('Message tronqué pour respecter la limite d\'affichage') && res7.length <= 500) {
        console.log('✅ TEST 7 PASSED (Truncated safely under char limit)');
        passedCount++;
    } else {
        console.error('❌ TEST 7 FAILED');
    }

    // --- TEST 8: TOP 5 CUSTOMERS BY SALES ---
    console.log('\n--- TEST 8 — TOP 5 CUSTOMERS BY SALES ---');
    const res8 = resultFormatterService.formatResult(
        [
            { CustomerKey: 12301, FirstName: 'Nichole', LastName: 'Nara', TotalSales: 13295.38 },
            { CustomerKey: 12132, FirstName: 'Kaitlyn', LastName: 'Henderson', TotalSales: 13294.27 },
            { CustomerKey: 12308, FirstName: 'Margaret', LastName: 'He', TotalSales: 13269.27 },
            { CustomerKey: 12131, FirstName: 'Randall', LastName: 'Dominguez', TotalSales: 13265.99 },
            { CustomerKey: 12300, FirstName: 'Adriana', LastName: 'Gonzalez', TotalSales: 13242.7 }
        ],
        { question: 'What are the top 5 customers by total sales?' }
    );
    console.log('Output:\n' + res8);
    if (
        res8.includes('1. *Nichole Nara*\n   • Revenue: 13,295.38') &&
        res8.includes('5. *Adriana Gonzalez*\n   • Revenue: 13,242.70') &&
        !res8.includes('12301') &&
        !res8.includes('TotalSales') &&
        res8.indexOf('Nichole Nara') < res8.indexOf('Kaitlyn Henderson')
    ) {
        console.log('✅ TEST 8 PASSED');
        passedCount++;
    } else {
        console.error('❌ TEST 8 FAILED');
    }

    // --- TEST 9: TOP 5 CUSTOMERS BY ORDER COUNT ---
    console.log('\n--- TEST 9 — TOP 5 CUSTOMERS BY ORDER COUNT ---');
    const res9 = resultFormatterService.formatResult(
        [
            { CustomerKey: 11091, FirstName: 'Dalton', LastName: 'Perez', OrderCount: 28 },
            { CustomerKey: 11176, FirstName: 'Mason', LastName: 'Roberts', OrderCount: 27 }
        ],
        { question: 'Top 5 customers by number of orders.' }
    );
    console.log('Output:\n' + res9);
    if (
        res9.includes('1. *Dalton Perez*\n   • Number of orders: 28') &&
        res9.includes('2. *Mason Roberts*\n   • Number of orders: 27') &&
        !res9.includes('11091') &&
        !res9.includes('OrderCount')
    ) {
        console.log('✅ TEST 9 PASSED');
        passedCount++;
    } else {
        console.error('❌ TEST 9 FAILED');
    }

    // --- TEST 10: TOP 5 PRODUCTS BY QUANTITY ---
    console.log('\n--- TEST 10 — TOP 5 PRODUCTS BY QUANTITY ---');
    const res10 = resultFormatterService.formatResult(
        [
            { ProductName: 'Water Bottle - 30 oz.', TotalQuantity: 4244 },
            { ProductName: 'AWC Logo Cap', TotalQuantity: 2190 }
        ],
        { question: 'Top 5 products by quantity' }
    );
    console.log('Output:\n' + res10);
    if (
        res10.includes('1. *Water Bottle - 30 oz.*\n   • Quantity sold: 4,244') &&
        res10.includes('2. *AWC Logo Cap*\n   • Quantity sold: 2,190') &&
        !res10.includes('TotalQuantity')
    ) {
        console.log('✅ TEST 10 PASSED');
        passedCount++;
    } else {
        console.error('❌ TEST 10 FAILED');
    }

    // --- TEST 11: SIMPLE CUSTOMER LISTINGS ---
    console.log('\n--- TEST 11 — SIMPLE CUSTOMER LISTINGS ---');
    const sampleCustomers = [
        { CustomerKey: 11000, FirstName: 'Jon', LastName: 'Yang' },
        { CustomerKey: 11001, FirstName: 'Eugene', LastName: 'Huang' }
    ];
    const res11a = resultFormatterService.formatResult(sampleCustomers, { question: 'Affiche les 5 premiers clients.' });
    const res11b = resultFormatterService.formatResult(sampleCustomers, { question: 'Show CustomerKey and name of first 5 customers.' });
    console.log('Output (default):\n' + res11a);
    if (
        res11a.includes('1. *Jon Yang*') &&
        res11a.includes('2. *Eugene Huang*') &&
        !res11a.includes('11000') &&
        res11b.includes('CustomerKey: 11000') &&
        res11b.includes('Jon Yang')
    ) {
        console.log('✅ TEST 11 PASSED');
        passedCount++;
    } else {
        console.error('❌ TEST 11 FAILED');
    }

    // --- TEST 12: COUNTRY REVENUE RESULTS ---
    console.log('\n--- TEST 12 — COUNTRY REVENUE RESULTS ---');
    const res12 = resultFormatterService.formatResult(
        [
            { CountryName: 'United States', TotalSales: 9389789.51 },
            { CountryName: 'Australia', TotalSales: 9061000.58 }
        ],
        { question: 'Show total sales revenue by country' }
    );
    console.log('Output:\n' + res12);
    if (
        res12.includes('1. *United States*\n   • Revenue: 9,389,789.51') &&
        res12.includes('2. *Australia*\n   • Revenue: 9,061,000.58')
    ) {
        console.log('✅ TEST 12 PASSED');
        passedCount++;
    } else {
        console.error('❌ TEST 12 FAILED');
    }

    // --- TEST 13: END-TO-END WHATSAPP FORMATTING & CHART COMPATIBILITY ---
    console.log('\n--- TEST 13 — WHATSAPP ORCHESTRATION FORMATTING ---');
    const origGetSchema = schemaService.getSchema.bind(schemaService);
    const origGenerateSQL = llmService.generateSQL.bind(llmService);
    const origConnectDB = sqlServer.connectDB;
    const origSendText = whatsappService.sendTextMessage.bind(whatsappService);
    const origSendImage = whatsappService.sendImageMessage.bind(whatsappService);
    const origGenPNG = chartService.generateChartPNG.bind(chartService);
    try {
        let sentText = '';
        let generatedChart = null;
        schemaService.getSchema = async () => ({
            tables: [
                { name: 'DimCustomer', columns: [{ name: 'CustomerKey' }, { name: 'FirstName' }, { name: 'LastName' }] },
                { name: 'FactInternetSales', columns: [{ name: 'CustomerKey' }, { name: 'SalesAmount' }] }
            ],
            relationships: []
        });
        llmService.generateSQL = async () =>
            'SELECT TOP 2 c.CustomerKey, c.FirstName, c.LastName, SUM(f.SalesAmount) AS TotalSales FROM FactInternetSales f JOIN DimCustomer c ON f.CustomerKey = c.CustomerKey GROUP BY c.CustomerKey, c.FirstName, c.LastName ORDER BY TotalSales DESC;';
        sqlServer.connectDB = async () => ({
            request: () => ({
                query: async () => ({
                    recordset: [
                        { CustomerKey: 12301, FirstName: 'Nichole', LastName: 'Nara', TotalSales: 13295.38 },
                        { CustomerKey: 12132, FirstName: 'Kaitlyn', LastName: 'Henderson', TotalSales: 13294.27 }
                    ]
                })
            })
        });
        whatsappService.sendTextMessage = async (to, text) => {
            sentText = text;
            return { success: true, messages: [{ id: 'wamid.fmt.1' }] };
        };
        chartService.generateChartPNG = async (chartData) => {
            generatedChart = chartData;
            return 'src/logs/mock.png';
        };
        whatsappService.sendImageMessage = async () => ({ success: true, messages: [{ id: 'wamid.img.1' }] });

        await chat2sqlService.handleIncomingMessage({
            id: `wamid_fmt_${Date.now()}`,
            from: '33699001122',
            type: 'text',
            text: { body: 'Affiche les 5 clients qui ont généré le plus de ventes.' }
        });

        assert.ok(sentText.includes('1. *Nichole Nara*\n   • Revenue: 13,295.38'));
        assert.ok(!sentText.includes('12301'));
        assert.ok(generatedChart && generatedChart.type === 'bar');
        assert.deepStrictEqual(generatedChart.labels, ['Nichole Nara', 'Kaitlyn Henderson']);
        console.log('✅ TEST 13 PASSED');
        passedCount++;
    } finally {
        schemaService.getSchema = origGetSchema;
        llmService.generateSQL = origGenerateSQL;
        sqlServer.connectDB = origConnectDB;
        whatsappService.sendTextMessage = origSendText;
        whatsappService.sendImageMessage = origSendImage;
        chartService.generateChartPNG = origGenPNG;
        chat2sqlService.processedMessages.clear();
    }

    console.log('\n====================================================');
    console.log(`📊 FORMATTER TEST SUMMARY: ${passedCount}/13 PASSED`);
    console.log('====================================================\n');
    process.exit(passedCount === 13 ? 0 : 1);
}

runTests();
