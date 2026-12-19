require('dotenv').config();

const { connectDB } = require('./src/database/sqlserver');

async function testDatabase() {
    try {
        const pool = await connectDB();

        const result = await pool.request().query(`
            SELECT TOP 5
                CustomerKey,
                FirstName,
                LastName,
                EmailAddress
            FROM DimCustomer
        `);

        console.log('📊 Clients récupérés :');
        console.table(result.recordset);

        await pool.close();

    } catch (error) {
        console.error('❌ Test échoué :');
        console.error(error.message);
    }
}

testDatabase();