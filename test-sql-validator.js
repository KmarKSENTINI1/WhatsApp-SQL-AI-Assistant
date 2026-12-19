require('dotenv').config();

const sqlService = require('./src/services/sql.service');
const { closeDB } = require('./src/database/sqlserver');

const validQueries = [
    {
        id: 'VALID 1',
        description: 'Simple SELECT TOP 5 authorized columns with semicolon',
        query: `
SELECT TOP 5 CustomerKey, FirstName, LastName
FROM DimCustomer;
        `
    },
    {
        id: 'VALID 2',
        description: 'Complex SELECT with JOIN, SUM, and GROUP BY',
        query: `
SELECT
    p.EnglishProductName AS ProductName,
    SUM(f.SalesAmount) AS TotalSales
FROM FactInternetSales f
JOIN DimProduct p
    ON f.ProductKey = p.ProductKey
GROUP BY p.EnglishProductName;
        `
    },
    {
        id: 'VALID 3',
        description: 'CTE query using WITH and SELECT',
        query: `
WITH Sales AS (
    SELECT SUM(SalesAmount) AS TotalSales
    FROM FactInternetSales
)
SELECT *
FROM Sales;
        `
    },
    {
        id: 'VALID 4 (Edge case)',
        description: 'SELECT query with keyword inside string literal',
        query: `
SELECT TOP 2 CustomerKey, FirstName, LastName
FROM DimCustomer
WHERE LastName = 'UPDATE';
        `
    }
];

const invalidQueries = [
    {
        id: 'INVALID 1',
        description: 'DELETE query',
        query: 'DELETE FROM DimCustomer;'
    },
    {
        id: 'INVALID 2',
        description: 'UPDATE query',
        query: "UPDATE DimCustomer SET FirstName = 'Test';"
    },
    {
        id: 'INVALID 3',
        description: 'DROP TABLE query',
        query: 'DROP TABLE DimCustomer;'
    },
    {
        id: 'INVALID 4',
        description: 'TRUNCATE TABLE query',
        query: 'TRUNCATE TABLE DimCustomer;'
    },
    {
        id: 'INVALID 5',
        description: 'INSERT query',
        query: "INSERT INTO DimCustomer (FirstName) VALUES ('Test');"
    },
    {
        id: 'INVALID 6',
        description: 'ALTER TABLE query',
        query: 'ALTER TABLE DimCustomer ADD TestColumn INT;'
    },
    {
        id: 'INVALID 7',
        description: 'EXEC stored procedure query',
        query: 'EXEC some_procedure;'
    },
    {
        id: 'INVALID 8',
        description: 'Multi-statement stacked query (SELECT followed by DELETE)',
        query: 'SELECT * FROM DimCustomer; DELETE FROM DimCustomer;'
    },
    {
        id: 'INVALID 9 (Edge case)',
        description: 'Comment trick attempting to bypass check (/* SELECT */ DELETE...)',
        query: '/* SELECT */ DELETE FROM DimCustomer;'
    }
];

async function runTests() {
    console.log('====================================================');
    console.log('🧪 RUNNING SQL VALIDATOR & SERVICE SECURITY TESTS');
    console.log('====================================================\n');

    let passedCount = 0;
    let failedCount = 0;

    // --- TEST VALID QUERIES ---
    console.log('--- 🟢 TESTING VALID QUERIES ---');
    for (const testCase of validQueries) {
        try {
            console.log(`\n▶ [${testCase.id}] ${testCase.description}`);
            
            // Execute via SQLService (validates and queries database)
            const result = await sqlService.executeQuery(testCase.query);
            
            console.log(`✅ [${testCase.id}] SUCCESS: Returned ${result.length} row(s).`);
            passedCount++;
        } catch (error) {
            console.error(`❌ [${testCase.id}] FAILED: Unexpected error: ${error.message}`);
            failedCount++;
        }
    }

    // --- TEST INVALID QUERIES ---
    console.log('\n--- 🔴 TESTING INVALID / DANGEROUS QUERIES ---');
    for (const testCase of invalidQueries) {
        try {
            console.log(`\n▶ [${testCase.id}] ${testCase.description}`);
            console.log(`   Query: "${testCase.query.replace(/\s+/g, ' ')}"`);

            // Attempt execution via SQLService
            await sqlService.executeQuery(testCase.query);

            console.error(`❌ [${testCase.id}] FAILED: Query was NOT rejected!`);
            failedCount++;
        } catch (error) {
            console.log(`✅ [${testCase.id}] REJECTED AS EXPECTED:`);
            console.log(`   Error: "${error.message}"`);
            passedCount++;
        }
    }

    console.log('\n====================================================');
    console.log(`📊 TEST SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED`);
    console.log('====================================================\n');

    await closeDB();
}

runTests();
