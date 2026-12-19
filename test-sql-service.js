require('dotenv').config();

const sqlService = require('./src/services/sql.service');
const { closeDB } = require('./src/database/sqlserver');

async function testSQLService() {
    try {
        console.log('🧪 Testing SQLService.executeQuery()...\n');

        const query = `
            SELECT TOP 5
                CustomerKey,
                FirstName,
                LastName,
                EnglishOccupation
            FROM DimCustomer;
        `;

        const result = await sqlService.executeQuery(query);

        console.log('📊 Query Results (TOP 5 Customers):');
        console.table(result);

    } catch (error) {
        console.error('❌ Test failed:');
        console.error(error.message);
    } finally {
        await closeDB();
    }
}

testSQLService();
