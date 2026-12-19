require('dotenv').config();

const llmService = require('./src/services/llm.service');
const promptService = require('./src/services/prompt.service');

// Minimal schema provided for testing
const minimalSchema = {
    tables: [
        {
            name: 'FactInternetSales',
            columns: [
                { name: 'SalesAmount', type: 'money', nullable: false, primaryKey: false },
                { name: 'ProductKey', type: 'int', nullable: false, primaryKey: false },
                { name: 'CustomerKey', type: 'int', nullable: false, primaryKey: false },
                { name: 'OrderDateKey', type: 'int', nullable: false, primaryKey: false }
            ]
        },
        {
            name: 'DimProduct',
            columns: [
                { name: 'ProductKey', type: 'int', nullable: false, primaryKey: true },
                { name: 'EnglishProductName', type: 'nvarchar', nullable: true, primaryKey: false }
            ]
        },
        {
            name: 'DimCustomer',
            columns: [
                { name: 'CustomerKey', type: 'int', nullable: false, primaryKey: true },
                { name: 'FirstName', type: 'nvarchar', nullable: true, primaryKey: false },
                { name: 'LastName', type: 'nvarchar', nullable: true, primaryKey: false }
            ]
        },
        {
            name: 'DimDate',
            columns: [
                { name: 'DateKey', type: 'int', nullable: false, primaryKey: true },
                { name: 'CalendarYear', type: 'smallint', nullable: true, primaryKey: false }
            ]
        }
    ],
    relationships: [
        { fromTable: 'FactInternetSales', fromColumn: 'ProductKey', toTable: 'DimProduct', toColumn: 'ProductKey' },
        { fromTable: 'FactInternetSales', fromColumn: 'CustomerKey', toTable: 'DimCustomer', toColumn: 'CustomerKey' },
        { fromTable: 'FactInternetSales', fromColumn: 'OrderDateKey', toTable: 'DimDate', toColumn: 'DateKey' }
    ]
};

async function testGemini() {
    try {
        console.log('🧪 Testing Gemini Text-to-SQL integration via LLMService...\n');

        const userQuestion = "What is the total revenue?";
        const systemPrompt = promptService.buildSystemPrompt(minimalSchema);

        const sql = await llmService.generateSQL(systemPrompt, userQuestion);

        console.log('\n========= SQL GEMINI =========');
        console.log(sql);
        console.log('==============================\n');

    } catch (error) {
        console.error('❌ Gemini Test failed:');
        console.error(error.message);
    }
}

testGemini();
