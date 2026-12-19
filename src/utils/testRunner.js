const assert = require('assert');
const sqlService = require('../services/sql.service');
const llmService = require('../services/llm.service');
const chartService = require('../services/chart.service');
const sessionService = require('../services/session.service');
const authMiddleware = require('../middleware/auth.middleware');
const notFoundMiddleware = require('../middleware/notFound.middleware');

async function runTests() {
  console.log('==================================================');
  console.log('🧪 RUNNING CHAT2SQL BACKEND TEST SUITE');
  console.log('==================================================\n');

  let passed = 0;
  let failed = 0;

  const test = (name, fn) => {
    try {
      fn();
      console.log(`✅ TEST PASSED: ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ TEST FAILED: ${name}`);
      console.error(`   Reason: ${err.message}`);
      failed++;
    }
  };

  const testAsync = async (name, fn) => {
    try {
      await fn();
      console.log(`✅ TEST PASSED (ASYNC): ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ TEST FAILED (ASYNC): ${name}`);
      console.error(`   Reason: ${err.message}`);
      failed++;
    }
  };

  // --- 1. SQL SAFETY VALIDATION ---
  test('SQL Validator - Permet uniquement les SELECT', () => {
    sqlService.validateQuery('SELECT TOP 10 * FROM Clients;');
    sqlService.validateQuery('  /* comment */ SELECT Nom FROM Clients -- inline comment');
  });

  test('SQL Validator - Bloque les modifications (DELETE/DROP/etc.)', () => {
    assert.throws(() => {
      sqlService.validateQuery('DELETE FROM Clients WHERE ID = 1;');
    }, /Only SELECT queries are permitted/);

    assert.throws(() => {
      sqlService.validateQuery('SELECT * FROM Clients; DROP TABLE Commandes;');
    }, /Dangerous command detected/);
  });

  // --- 2. FORMATTING SERVICES ---
  test('Formatters - Conversion en Texte simple', () => {
    const data = [{ ID: 1, Nom: 'Alice' }, { ID: 2, Nom: 'Bob' }];
    const text = chartService.formatToText(data);
    assert.ok(text.includes('Alice'));
    assert.ok(text.includes('Bob'));
  });

  test('Formatters - Conversion en Tableau ASCII', () => {
    const data = [{ ID: 1, Nom: 'Alice' }];
    const table = chartService.formatToTable(data);
    assert.ok(table.includes('+----+-------+'));
    assert.ok(table.includes('| ID | Nom   |'));
  });

  // --- 3. SESSION MANAGEMENT ---
  test('Session Service - Création et historique', () => {
    const phone = '33612345678';
    sessionService.clearSession(phone);

    const session = sessionService.getSession(phone);
    assert.equal(session.history.length, 0);

    sessionService.addMessage(phone, 'user', 'Hello');
    sessionService.addMessage(phone, 'model', 'Hi');
    
    const updatedSession = sessionService.getSession(phone);
    assert.equal(updatedSession.history.length, 2);
    assert.equal(updatedSession.history[0].content, 'Hello');
  });

  // --- 4. AUTH MIDDLEWARE ---
  test('Auth Middleware - Bloque si token manquant', () => {
    const req = { headers: {} };
    let errorReturned = null;
    const next = (err) => { errorReturned = err; };

    authMiddleware(req, {}, next);
    assert.ok(errorReturned);
    assert.equal(errorReturned.status, 401);
  });

  // --- 5. 404 MIDDLEWARE ---
  test('404 Middleware - Renvoie une erreur Not Found', () => {
    const req = { method: 'GET', originalUrl: '/unknown-route' };
    let errorReturned = null;
    const next = (err) => { errorReturned = err; };

    notFoundMiddleware(req, {}, next);
    assert.ok(errorReturned);
    assert.equal(errorReturned.status, 404);
  });

  // --- 6. LLM SQL TRANSLATION MOCK/EXECUTION ---
  await testAsync("LLM Translation - Simulation sans clé d'API", async () => {
    const sql = await llmService.generateSQL('Montre-moi tous les clients');
    assert.ok(sql.includes('SELECT'));
  });

  console.log('\n==================================================');
  console.log(`📊 TEST RUN SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('==================================================');

  if (failed > 0) {
    process.exit(1);
  } else {
    console.log('✨ All tests passed. Exiting cleanly.');
    process.exit(0);
  }
}

// Run test runner directly if called from CLI
if (require.main === module) {
  runTests();
}

module.exports = runTests;
