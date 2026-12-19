
const sqlValidator = require('./src/utils/sql-validator');
console.log(
    'DELETE bloqué :',
    (() => {
        try {
            sqlValidator.validate('DELETE FROM DimCustomer');
            return false;
        } catch (error) {
            return true;
        }
    })()
);

const tests = [
    'SELECT CustomerKey, FirstName, LastName FROM DimCustomer',
    'DELETE FROM DimCustomer',
    'DROP TABLE DimCustomer',
    'UPDATE DimCustomer SET FirstName = \'Test\'',
    'SELECT * FROM DimCustomer; DELETE FROM DimCustomer'
];

console.log('\n===== TEST SQL VALIDATOR =====\n');

for (const query of tests) {
    try {
        sqlValidator.validate(query);
        console.log('AUTORISÉ :', query);
    } catch (error) {
        console.log('BLOQUÉ :', query);
        console.log('Raison :', error.message);
    }

    console.log('-----------------------------');
}

console.log('\n===== FIN DES TESTS =====\n');
