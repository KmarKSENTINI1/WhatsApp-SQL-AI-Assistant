const assert = require('assert');
const sessionService = require('./src/services/session.service');
const promptService = require('./src/services/prompt.service');
const llmService = require('./src/services/llm.service');
const textToSQLService = require('./src/services/text-to-sql.service');
const chat2sqlService = require('./src/services/chat2sql.service');
const schemaService = require('./src/services/schema.service');
const sqlService = require('./src/services/sql.service');
const sqlServer = require('./src/database/sqlserver');
const whatsappService = require('./src/services/whatsapp.service');
const chartService = require('./src/services/chart.service');
const SQL_REFUSAL_MESSAGES = require('./src/utils/sql-refusal-messages');

let passed = 0;
let failed = 0;

const MOCK_SCHEMA = {
    tables: [
        {
            name: 'DimCustomer',
            description: 'Customer dimension',
            columns: [
                { name: 'CustomerKey', type: 'int', nullable: false, isPrimaryKey: true },
                { name: 'GeographyKey', type: 'int', nullable: true, isPrimaryKey: false }
            ]
        },
        {
            name: 'DimGeography',
            description: 'Geography dimension',
            columns: [
                { name: 'GeographyKey', type: 'int', nullable: false, isPrimaryKey: true },
                { name: 'SalesTerritoryKey', type: 'int', nullable: true, isPrimaryKey: false }
            ]
        },
        {
            name: 'DimSalesTerritory',
            description: 'Sales territory dimension',
            columns: [
                { name: 'SalesTerritoryKey', type: 'int', nullable: false, isPrimaryKey: true },
                { name: 'SalesTerritoryRegion', type: 'nvarchar', nullable: true, isPrimaryKey: false },
                { name: 'SalesTerritoryCountry', type: 'nvarchar', nullable: true, isPrimaryKey: false }
            ]
        },
        {
            name: 'DimDate',
            description: 'Date dimension',
            columns: [
                { name: 'DateKey', type: 'int', nullable: false, isPrimaryKey: true },
                { name: 'CalendarYear', type: 'smallint', nullable: false, isPrimaryKey: false }
            ]
        },
        {
            name: 'FactInternetSales',
            description: 'Internet sales fact table',
            columns: [
                { name: 'SalesOrderNumber', type: 'nvarchar', nullable: false, isPrimaryKey: true },
                { name: 'OrderDateKey', type: 'int', nullable: false, isPrimaryKey: false },
                { name: 'CustomerKey', type: 'int', nullable: false, isPrimaryKey: false },
                { name: 'SalesTerritoryKey', type: 'int', nullable: false, isPrimaryKey: false },
                { name: 'SalesAmount', type: 'money', nullable: false, isPrimaryKey: false }
            ]
        }
    ],
    relationships: [
        { fromTable: 'FactInternetSales', fromColumn: 'OrderDateKey', toTable: 'DimDate', toColumn: 'DateKey' },
        { fromTable: 'DimCustomer', fromColumn: 'GeographyKey', toTable: 'DimGeography', toColumn: 'GeographyKey' },
        { fromTable: 'DimGeography', fromColumn: 'SalesTerritoryKey', toTable: 'DimSalesTerritory', toColumn: 'SalesTerritoryKey' }
    ]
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

function resetAllSessions() {
    sessionService.sessions.clear();
    if (chat2sqlService.processedMessages) {
        chat2sqlService.processedMessages.clear();
    }
}

async function runAllTests() {
    console.log('\n======================================================');
    console.log('🧪 Phase 3.3 — Session Management Integration Tests');
    console.log('======================================================\n');

    // Save originals for restoration
    const origGetSchema = schemaService.getSchema.bind(schemaService);
    const origConnectDB = sqlServer.connectDB;
    const origGenerateSQL = llmService.generateSQL.bind(llmService);
    const origSendText = whatsappService.sendTextMessage.bind(whatsappService);
    const origSendImage = whatsappService.sendImageMessage.bind(whatsappService);
    const origGeneratePNG = chartService.generateChartPNG.bind(chartService);

    const restoreOriginals = () => {
        schemaService.getSchema = origGetSchema;
        sqlServer.connectDB = origConnectDB;
        llmService.generateSQL = origGenerateSQL;
        whatsappService.sendTextMessage = origSendText;
        whatsappService.sendImageMessage = origSendImage;
        chartService.generateChartPNG = origGeneratePNG;
    };

    try {
        // 1. Session creation
        await runTest('1. Session creation creates isolated empty session for new sender', async () => {
            resetAllSessions();
            const user1 = '33610000001';
            const session = sessionService.getSession(user1);
            assert.strictEqual(session.phoneNumber, user1);
            assert.ok(Array.isArray(session.history));
            assert.strictEqual(session.history.length, 0);
            assert.strictEqual(session.lastQuestion, null);
            assert.strictEqual(session.lastQuery, null);
            assert.strictEqual(session.lastRowCount, 0);
            assert.strictEqual(typeof session.lastActivity, 'number');
        });

        // 2. Session retrieval
        await runTest('2. Session retrieval returns existing session with preserved state', async () => {
            resetAllSessions();
            const user1 = '33610000002';
            const s1 = sessionService.getSession(user1);
            s1.lastQuestion = 'Test retrieval';
            const s2 = sessionService.getSession(user1);
            assert.strictEqual(s1, s2);
            assert.strictEqual(s2.lastQuestion, 'Test retrieval');
        });

        // 3. Session update
        await runTest('3. Session update tracks user/model messages and last SQL info', async () => {
            resetAllSessions();
            const user1 = '33610000003';
            sessionService.addMessage(user1, 'user', 'Show total sales');
            const sql = 'SELECT SUM(SalesAmount) AS TotalSales FROM FactInternetSales';
            sessionService.setLastSQLInfo(user1, sql, [{ TotalSales: 29358677.22 }]);
            sessionService.addMessage(user1, 'model', 'Total sales are 29,358,677.22.');

            const ctx = sessionService.getConversationContext(user1);
            assert.strictEqual(ctx.history.length, 2);
            assert.strictEqual(ctx.history[0].role, 'user');
            assert.strictEqual(ctx.history[0].content, 'Show total sales');
            assert.strictEqual(ctx.history[1].role, 'model');
            assert.strictEqual(ctx.lastQuestion, 'Show total sales');
            assert.strictEqual(ctx.lastQuery, sql);
            assert.strictEqual(ctx.lastRowCount, 1);
        });

        // 4. Session expiration
        await runTest('4. Session expiration resets stale session history and metadata', async () => {
            resetAllSessions();
            const user1 = '33610000004';
            sessionService.addMessage(user1, 'user', 'Old question before timeout');
            sessionService.setLastSQLInfo(user1, 'SELECT COUNT(*) AS C FROM DimCustomer', [{ C: 18484 }]);

            const rawSession = sessionService.sessions.get(user1);
            rawSession.lastActivity = Date.now() - (sessionService.SESSION_TIMEOUT + 5000);

            const refreshed = sessionService.getSession(user1);
            assert.strictEqual(refreshed.history.length, 0);
            assert.strictEqual(refreshed.lastQuestion, null);
            assert.strictEqual(refreshed.lastQuery, null);
            assert.strictEqual(refreshed.lastRowCount, 0);
        });

        // 5. History size limitation
        await runTest('5. History size limitation enforces MAX_HISTORY_LENGTH cap', async () => {
            resetAllSessions();
            const user1 = '33610000005';
            const totalToAdd = sessionService.MAX_HISTORY_LENGTH + 5;
            for (let i = 1; i <= totalToAdd; i++) {
                sessionService.addMessage(user1, i % 2 === 1 ? 'user' : 'model', `Turn message #${i}`);
            }
            const ctx = sessionService.getConversationContext(user1);
            assert.strictEqual(ctx.history.length, sessionService.MAX_HISTORY_LENGTH);
            assert.strictEqual(ctx.history[0].content, 'Turn message #6');
            assert.strictEqual(ctx.history[ctx.history.length - 1].content, `Turn message #${totalToAdd}`);
        });

        // 6. Isolation between two WhatsApp users
        await runTest('6. Session isolation prevents cross-user context leakage', async () => {
            resetAllSessions();
            const userA = '33611110001';
            const userB = '33622220002';
            const seenContexts = [];
            const sentMessages = [];

            schemaService.getSchema = async () => MOCK_SCHEMA;
            sqlServer.connectDB = async () => ({
                request: () => ({
                    query: async () => ({ recordset: [{ TotalCustomers: 18484 }] })
                })
            });
            llmService.generateSQL = async (systemPrompt, question, sessionContext) => {
                seenContexts.push({ question, systemPrompt, history: sessionContext ? [...sessionContext.history] : [] });
                return 'SELECT COUNT(*) AS TotalCustomers FROM DimCustomer';
            };
            whatsappService.sendTextMessage = async (to, text) => {
                sentMessages.push({ to, text });
                return { success: true };
            };
            chartService.generateChartPNG = async () => null;

            await chat2sqlService.handleIncomingMessage({
                id: 'wamid-iso-a1',
                from: userA,
                type: 'text',
                text: { body: 'Total number of customers' }
            });

            await chat2sqlService.handleIncomingMessage({
                id: 'wamid-iso-b1',
                from: userB,
                type: 'text',
                text: { body: 'Total sales revenue' }
            });

            assert.strictEqual(seenContexts.length, 2);
            // User B must see empty history and zero mention of User A's question
            assert.strictEqual(seenContexts[1].history.length, 0);
            assert.ok(!seenContexts[1].systemPrompt.includes('Total number of customers'));

            const ctxA = sessionService.getConversationContext(userA);
            const ctxB = sessionService.getConversationContext(userB);
            assert.strictEqual(ctxA.lastQuestion, 'Total number of customers');
            assert.strictEqual(ctxB.lastQuestion, 'Total sales revenue');
            assert.ok(!JSON.stringify(ctxB).includes('Total number of customers'));
            assert.ok(!JSON.stringify(ctxA).includes('Total sales revenue'));
            assert.strictEqual(sentMessages.length, 2);
        });

        // 7. Multi-turn context retrieval (Prompt + Chat2SQL + Fallback)
        await runTest('7. Multi-turn context enables follow-up grouping without reusing old SQL verbatim', async () => {
            resetAllSessions();
            const userA = '33633330003';
            const capturedTurns = [];
            const executedQueries = [];

            schemaService.getSchema = async () => MOCK_SCHEMA;
            sqlServer.connectDB = async () => ({
                request: () => ({
                    query: async (sql) => {
                        executedQueries.push(sql);
                        if (sql.includes('GROUP BY')) {
                            return {
                                recordset: [
                                    { CalendarYear: 2013, TotalSales: 16351550.34 },
                                    { CalendarYear: 2014, TotalSales: 45694.72 }
                                ]
                            };
                        }
                        return { recordset: [{ TotalSales: 29358677.22 }] };
                    }
                })
            });

            // Use real _generateFallbackSQL through mocked generateSQL that checks prompt + context injection
            llmService.generateSQL = async (systemPrompt, userQuestion, sessionContext) => {
                capturedTurns.push({ userQuestion, systemPrompt, sessionContext });
                return llmService._generateFallbackSQL(userQuestion, sessionContext);
            };
            whatsappService.sendTextMessage = async () => ({ success: true });
            whatsappService.sendImageMessage = async () => ({ success: true });
            chartService.generateChartPNG = async () => null; // avoid external QuickChart call

            // Turn 1
            await chat2sqlService.handleIncomingMessage({
                id: 'wamid-mt-1',
                from: userA,
                type: 'text',
                text: { body: 'Show me the total sales.' }
            });

            // Turn 2 (contextual follow-up)
            await chat2sqlService.handleIncomingMessage({
                id: 'wamid-mt-2',
                from: userA,
                type: 'text',
                text: { body: 'Group them by year.' }
            });

            assert.strictEqual(capturedTurns.length, 2);
            assert.strictEqual(executedQueries.length, 2);
            // Turn 2 prompt must include Turn 1 context
            assert.ok(capturedTurns[1].systemPrompt.includes('CONVERSATION CONTEXT'));
            assert.ok(capturedTurns[1].systemPrompt.includes('Show me the total sales.'));
            // Turn 2 must NOT blindly execute Turn 1's SQL
            assert.notStrictEqual(executedQueries[1], executedQueries[0]);
            assert.ok(/GROUP BY.*CalendarYear/i.test(executedQueries[1]));
            assert.ok(/SUM\(f\.SalesAmount\)/i.test(executedQueries[1]));

            // Also verify fallback customer-context follow-up ("Total number of customers" -> "Group them by territory.")
            const customerContext = {
                history: [
                    { role: 'user', content: 'Total number of customers' },
                    { role: 'model', content: '18,484' }
                ]
            };
            const customerFollowupSQL = llmService._generateFallbackSQL('Group them by territory.', customerContext);
            assert.ok(/COUNT\(DISTINCT .*CustomerKey\)\s+AS\s+CustomerCount/i.test(customerFollowupSQL));
            assert.ok(/GROUP BY.*SalesTerritoryRegion/i.test(customerFollowupSQL));
        });

        // 8. Missing and malformed session recovery
        await runTest('8. Missing or malformed session inputs recover safely without crashing', async () => {
            resetAllSessions();
            // Empty / null sender for getConversationContext returns safe default
            const emptyCtx = sessionService.getConversationContext('');
            assert.deepStrictEqual(emptyCtx, {
                history: [],
                lastQuestion: null,
                lastQuery: null,
                lastRowCount: 0
            });
            assert.strictEqual(sessionService.getConversationContext(null).history.length, 0);

            // Missing sender for getSession throws cleanly
            assert.throws(() => sessionService.getSession('   '), /Sender ID is required/);

            // Corrupt existing session payload recovers safely
            const user = '33644440004';
            sessionService.sessions.set(user, {
                phoneNumber: user,
                history: 'CORRUPTED_STRING',
                lastQuestion: { invalid: true },
                lastQuery: 12345,
                lastRowCount: 'NaN',
                lastActivity: 'not-a-timestamp'
            });

            const recovered = sessionService.getSession(user);
            assert.ok(Array.isArray(recovered.history));
            assert.strictEqual(recovered.history.length, 0);
            assert.strictEqual(recovered.lastQuestion, null);
            assert.strictEqual(recovered.lastQuery, null);

            // Prompt formatting handles malformed context safely
            assert.strictEqual(promptService.formatConversationContext(null), '');
            assert.strictEqual(promptService.formatConversationContext({ history: 'bad' }), '');
        });

        // 9. Session cleanup behavior
        await runTest('9. Session cleanup removes expired sessions and preserves active ones', async () => {
            resetAllSessions();
            const expiredUser = '33655550001';
            const activeUser = '33655550002';

            sessionService.addMessage(expiredUser, 'user', 'Expired question');
            sessionService.addMessage(activeUser, 'user', 'Active question');

            // Expire only expiredUser
            sessionService.sessions.get(expiredUser).lastActivity =
                Date.now() - (sessionService.SESSION_TIMEOUT + 10000);

            const removedCount = sessionService.cleanupExpiredSessions();
            assert.strictEqual(removedCount, 1);
            assert.strictEqual(sessionService.sessions.has(expiredUser), false);
            assert.strictEqual(sessionService.sessions.has(activeUser), true);

            sessionService.clearSession(activeUser);
            assert.strictEqual(sessionService.sessions.has(activeUser), false);
        });

        // 10. SQL validation remains active for contextual questions
        await runTest('10. SQLValidator still blocks dangerous SQL during contextual follow-ups', async () => {
            resetAllSessions();
            const user = '33666660006';
            const sentMessages = [];
            let dbCalled = false;

            schemaService.getSchema = async () => MOCK_SCHEMA;
            sqlServer.connectDB = async () => {
                dbCalled = true;
                return { request: () => ({ query: async () => ({ recordset: [{ TotalSales: 100 }] }) }) };
            };
            whatsappService.sendTextMessage = async (to, text) => {
                sentMessages.push(text);
                return { success: true };
            };
            chartService.generateChartPNG = async () => null;

            // Seed Turn 1 legitimately
            llmService.generateSQL = async () => 'SELECT SUM(SalesAmount) AS TotalSales FROM FactInternetSales';
            await chat2sqlService.handleIncomingMessage({
                id: 'wamid-sec-1',
                from: user,
                type: 'text',
                text: { body: 'Show total sales' }
            });
            assert.strictEqual(dbCalled, true);
            dbCalled = false;

            // Turn 2: LLM tries returning system variable / destructive SQL despite benign follow-up text
            llmService.generateSQL = async () => 'SELECT @@VERSION; DELETE FROM DimCustomer';
            await chat2sqlService.handleIncomingMessage({
                id: 'wamid-sec-2',
                from: user,
                type: 'text',
                text: { body: 'Also show server version' }
            });

            assert.strictEqual(dbCalled, false, 'Blocked contextual SQL must NEVER reach SQL Server');
            assert.strictEqual(sentMessages.length, 2);
            assert.ok(sentMessages[1].includes('Désolé'));
            // Stored history must still only have Turn 1 (rejected Turn 2 not saved)
            const ctx = sessionService.getConversationContext(user);
            assert.strictEqual(ctx.history.length, 2);
        });

        // 11. Disabled tables and restricted columns remain blocked in contextual follow-up turns
        await runTest('11. Disabled tables and restricted columns remain blocked in follow-ups', async () => {
            resetAllSessions();
            const user = '33677770007';
            const sentMessages = [];
            let dbCalled = false;

            schemaService.getSchema = async () => MOCK_SCHEMA;
            sqlServer.connectDB = async () => {
                dbCalled = true;
                return { request: () => ({ query: async () => ({ recordset: [{ TotalCustomers: 18484 }] }) }) };
            };
            whatsappService.sendTextMessage = async (to, text) => {
                sentMessages.push(text);
                return { success: true };
            };
            chartService.generateChartPNG = async () => null;

            // Turn 1 valid
            llmService.generateSQL = async () => 'SELECT COUNT(*) AS TotalCustomers FROM DimCustomer';
            await chat2sqlService.handleIncomingMessage({
                id: 'wamid-col-1',
                from: user,
                type: 'text',
                text: { body: 'Total number of customers' }
            });
            dbCalled = false;

            // Turn 2a: disabled table DimEmployee
            llmService.generateSQL = async () => 'SELECT FirstName, BaseRate FROM DimEmployee';
            await chat2sqlService.handleIncomingMessage({
                id: 'wamid-col-2a',
                from: user,
                type: 'text',
                text: { body: 'Group them by employee' }
            });
            assert.strictEqual(dbCalled, false);
            assert.strictEqual(sentMessages[1], SQL_REFUSAL_MESSAGES.UNAUTHORIZED_TABLE);

            // Turn 2b: restricted column DimCustomer.EmailAddress
            llmService.generateSQL = async () => 'SELECT CustomerKey, EmailAddress FROM DimCustomer';
            await chat2sqlService.handleIncomingMessage({
                id: 'wamid-col-2b',
                from: user,
                type: 'text',
                text: { body: 'Include their email address too' }
            });
            assert.strictEqual(dbCalled, false);
            assert.ok(
                sentMessages[2] === SQL_REFUSAL_MESSAGES.UNAUTHORIZED_COLUMN ||
                sentMessages[2].includes('Désolé'),
                `Expected refusal message, got: ${sentMessages[2]}`
            );
        });

        // 12. No raw message content or raw phone numbers exposed in logs
        await runTest('12. No raw WhatsApp message text, phone numbers, or credentials appear in logs or sessions', async () => {
            resetAllSessions();
            const secretPhone = '33699887766';
            const secretQuestion = 'SECRET_WHATSAPP_QUESTION_ALPHA_999';
            const secretAnswerValue = 'SECRET_ANSWER_BETA_888';

            schemaService.getSchema = async () => MOCK_SCHEMA;
            sqlServer.connectDB = async () => ({
                request: () => ({
                    query: async () => ({ recordset: [{ Region: secretAnswerValue, Total: 42 }] })
                })
            });
            llmService.generateSQL = async () => 'SELECT SalesTerritoryRegion AS Region, COUNT(*) AS Total FROM DimSalesTerritory GROUP BY SalesTerritoryRegion';
            whatsappService.sendTextMessage = async () => ({ success: true });
            chartService.generateChartPNG = async () => null;

            const capturedLogs = [];
            const origLog = console.log;
            const origWarn = console.warn;
            const origError = console.error;
            console.log = (...args) => capturedLogs.push(args.map(String).join(' '));
            console.warn = (...args) => capturedLogs.push(args.map(String).join(' '));
            console.error = (...args) => capturedLogs.push(args.map(String).join(' '));

            try {
                await chat2sqlService.handleIncomingMessage({
                    id: 'wamid-log-1',
                    from: secretPhone,
                    type: 'text',
                    text: { body: secretQuestion }
                });
                sessionService.clearSession(secretPhone);
            } finally {
                console.log = origLog;
                console.warn = origWarn;
                console.error = origError;
            }

            const logBlob = capturedLogs.join('\n');
            assert.ok(!logBlob.includes(secretPhone), 'Raw phone number must not appear in logs');
            assert.ok(!logBlob.includes(secretQuestion), 'Raw WhatsApp question must not appear in logs');
            assert.ok(!logBlob.includes(secretAnswerValue), 'Query result answer text must not appear in logs');
            assert.ok(logBlob.includes('***7766'), 'Expected masked sender suffix ***7766 in session logs');

            // Also verify no API keys/secrets stored on session objects
            sessionService.addMessage(secretPhone, 'user', 'Check session keys');
            const sessionKeys = Object.keys(sessionService.getSession(secretPhone));
            assert.ok(!sessionKeys.some(k => /token|key|password|secret/i.test(k)));
        });
    } finally {
        restoreOriginals();
        resetAllSessions();
    }

    console.log('\n------------------------------------------------------');
    console.log(`📊 Phase 3.3 Session Management Summary: ${passed} passed, ${failed} failed`);
    console.log('------------------------------------------------------\n');
    process.exit(failed > 0 ? 1 : 0);
}

runAllTests();
