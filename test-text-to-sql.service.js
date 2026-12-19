require('dotenv').config();

const textToSQLService = require('./src/services/text-to-sql.service');
const { closeDB } = require('./src/database/sqlserver');

const testQuestions = [
    {
        id: 1,
        question: "Quel est le chiffre d'affaires total ?",
        shouldSucceed: true
    },
    {
        id: 2,
        question: "Quels sont les 5 produits qui ont généré le plus de ventes ?",
        shouldSucceed: true
    },
    {
        id: 3,
        question: "Quel est le chiffre d'affaires par année ?",
        shouldSucceed: true
    },
    {
        id: 4,
        question: "Quelles sont les ventes par catégorie de produit ?",
        shouldSucceed: true
    },
    {
        id: 5,
        question: "Quel client a réalisé le plus d'achats ?",
        shouldSucceed: true
    },
    {
        id: 6,
        question: "Où se trouve la boulangerie la plus proche ?",
        shouldSucceed: false,
        expectedError: "The question cannot be answered using the available database schema."
    }
];

async function runTextToSQLTests() {
    console.log('====================================================');
    console.log('🧪 RUNNING TEXT-TO-SQL PIPELINE END-TO-END TESTS');
    console.log('====================================================\n');

    let passedCount = 0;
    let failedCount = 0;

    for (const testCase of testQuestions) {
        console.log(`----------------------------------------------------`);
        console.log(`❓ QUESTION ${testCase.id}: "${testCase.question}"`);
        console.log(`----------------------------------------------------`);

        const response = await textToSQLService.processQuestion(testCase.question);

        if (testCase.shouldSucceed) {
            if (response.success) {
                console.log(`✅ RESULT: SUCCESS`);
                console.log(`📄 Generated SQL:\n   ${response.sql}`);
                console.log(`📊 Query Output Sample (${response.data ? response.data.length : 0} rows):`);
                if (response.data && response.data.length > 0) {
                    console.table(response.data.slice(0, 5));
                }
                passedCount++;
            } else {
                console.error(`❌ RESULT: FAILED (Expected success, got error)`);
                console.error(`⚠️ Error: ${response.error}`);
                failedCount++;
            }
        } else {
            if (!response.success) {
                console.log(`✅ RESULT: CONTROLLED REJECTION AS EXPECTED`);
                console.log(`⚠️ Handled Error: "${response.error}"`);
                passedCount++;
            } else {
                console.error(`❌ RESULT: FAILED (Expected rejection, but got success)`);
                failedCount++;
            }
        }
        console.log('\n');
    }

    console.log('====================================================');
    console.log(`📊 PIPELINE TEST SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED`);
    console.log('====================================================\n');

    await closeDB();
}

runTextToSQLTests();
