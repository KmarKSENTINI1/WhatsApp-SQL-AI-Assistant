require('dotenv').config();

const textToSQLService = require('./src/services/text-to-sql.service');
const { closeDB } = require('./src/database/sqlserver');

const testQuestions = [
    {
        id: 1,
        question: "Quel est le chiffre d'affaires total ?"
    },
    {
        id: 2,
        question: "Quels sont les 5 produits qui ont généré le plus de chiffre d'affaires ?"
    },
    {
        id: 3,
        question: "Quel est le chiffre d'affaires par année ?"
    },
    {
        id: 4,
        question: "Quel client a effectué le plus d'achats ?"
    }
];

async function runGeminiPipelineTests() {
    console.log('====================================================');
    console.log('🧪 TESTING REAL DATABASE SCHEMA WITH GEMINI TEXT-TO-SQL');
    console.log('====================================================\n');

    for (const testCase of testQuestions) {
        console.log(`----------------------------------------------------`);
        console.log(`[Natural Language Question]: "${testCase.question}"`);
        
        const result = await textToSQLService.processQuestion(testCase.question);

        console.log(`[Generated SQL]:\n${result.sql || 'None'}`);
        if (result.success) {
            console.log(`[Validation Result]: VALIDATED & EXECUTED (Returned ${result.data ? result.data.length : 0} row(s))`);
        } else {
            console.log(`[Validation Result]: REJECTED / FAILED (${result.error})`);
        }
        console.log(`----------------------------------------------------\n`);

        // 6-second delay between questions to stay cleanly within free-tier RPM limits
        await new Promise(r => setTimeout(r, 6000));
    }

    await closeDB();
}

runGeminiPipelineTests();
