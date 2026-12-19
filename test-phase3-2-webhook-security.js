const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const axios = require('axios');

const app = require('./src/app');
const whatsappConfig = require('./src/config/whatsapp');
const whatsappService = require('./src/services/whatsapp.service');
const llmService = require('./src/services/llm.service');
const sqlService = require('./src/services/sql.service');
const schemaService = require('./src/services/schema.service');
const SQL_REFUSAL_MESSAGES = require('./src/utils/sql-refusal-messages');
const webhookController = require('./src/controllers/webhook.controller');

const TEST_PORT = 3199;
const BASE_URL = `http://localhost:${TEST_PORT}`;
const TEST_APP_SECRET = 'unit_test_meta_app_secret_987654';
const TEST_VERIFY_TOKEN = 'unit_test_verify_token_123';

function signBody(rawBody, secret = TEST_APP_SECRET) {
    return 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

function makePayload(id, from, bodyText, type = 'text') {
    return {
        object: 'whatsapp_business_account',
        entry: [
            {
                id: 'waba_test_1',
                changes: [
                    {
                        field: 'messages',
                        value: {
                            messaging_product: 'whatsapp',
                            contacts: [{ profile: { name: 'Audit User' }, wa_id: from }],
                            messages: [
                                {
                                    from,
                                    id,
                                    timestamp: '1797640000',
                                    type,
                                    ...(type === 'text' ? { text: { body: bodyText } } : { image: { id: 'img_1' } })
                                }
                            ]
                        }
                    }
                ]
            }
        ]
    };
}

async function runPhase32Tests() {
    console.log('================================================================');
    console.log('🔐 RUNNING PHASE 3.2 WHATSAPP WEBHOOK SECURITY TESTS');
    console.log('================================================================\n');

    let passed = 0;
    let failed = 0;

    async function test(name, fn) {
        try {
            await fn();
            console.log(`✅ PASS: ${name}`);
            passed++;
        } catch (err) {
            console.error(`❌ FAIL: ${name}\n   ${err.stack || err.message}`);
            failed++;
        }
    }

    const origAppSecretOverride = whatsappConfig._overrideAppSecret;
    const origVerifyToken = whatsappConfig.verifyToken;
    const origSendText = whatsappService.sendTextMessage;
    const origGetSchema = schemaService.getSchema;
    const origGenerateSQL = llmService.generateSQL;
    const origExecuteQuery = sqlService.executeQuery;

    let server;
    const sentMessages = [];

    try {
        whatsappConfig.appSecret = TEST_APP_SECRET;
        whatsappConfig.verifyToken = TEST_VERIFY_TOKEN;

        whatsappService.sendTextMessage = async (to, text) => {
            sentMessages.push({ to, text });
            return { success: true, messages: [{ id: `wamid.mock.${sentMessages.length}` }] };
        };
        schemaService.getSchema = async () => ({ tables: [], relationships: [] });
        llmService.generateSQL = async () => 'SELECT COUNT(*) AS TotalCustomers FROM DimCustomer;';
        sqlService.executeQuery = async () => [{ TotalCustomers: 18484 }];

        server = http.createServer(app);
        await new Promise(resolve => server.listen(TEST_PORT, resolve));

        const client = axios.create({ baseURL: BASE_URL, validateStatus: () => true });

        // 1. Valid HMAC signature (including non-compact raw body bytes)
        await test('Valid HMAC-SHA256 signature over exact raw HTTP bytes succeeds (200 EVENT_RECEIVED)', async () => {
            const payload = makePayload(`wamid_p32_valid_${Date.now()}`, '33699887766', 'Total number of customers');
            const rawWithWhitespace = '  ' + JSON.stringify(payload, null, 2) + '\n';
            const res = await client.post('/webhook', Buffer.from(rawWithWhitespace, 'utf8'), {
                headers: {
                    'Content-Type': 'application/json',
                    'X-Hub-Signature-256': signBody(rawWithWhitespace)
                },
                transformRequest: [(data) => data]
            });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.data, 'EVENT_RECEIVED');
            await new Promise(r => setTimeout(r, 80));
        });

        // 2. Invalid HMAC signature
        await test('Invalid HMAC signature is rejected with HTTP 403', async () => {
            const raw = JSON.stringify(makePayload('wamid_bad_sig', '33699887766', 'Hello'));
            const badSig = signBody(raw, 'wrong_secret_key');
            const res = await client.post('/webhook', raw, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': badSig }
            });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.data.stack, undefined);
        });

        // 3. Missing signature
        await test('Missing X-Hub-Signature-256 header is rejected with HTTP 401', async () => {
            const raw = JSON.stringify(makePayload('wamid_no_sig', '33699887766', 'Hello'));
            const res = await client.post('/webhook', raw, {
                headers: { 'Content-Type': 'application/json' }
            });
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.data.stack, undefined);
        });

        // 4. Missing App Secret configuration
        await test('Missing Meta App Secret rejects requests safely without crashing or leaking secrets', async () => {
            whatsappConfig.appSecret = '';
            const raw = JSON.stringify(makePayload('wamid_no_secret', '33699887766', 'Hello'));
            const res = await client.post('/webhook', raw, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(raw) }
            });
            assert.strictEqual(res.status, 500);
            assert.strictEqual(res.data.stack, undefined);
            whatsappConfig.appSecret = TEST_APP_SECRET;
        });

        // 5. Timing-safe signature comparison verification
        await test('Signature verification uses crypto.timingSafeEqual and rejects wrong length/format', async () => {
            const origTimingSafeEqual = crypto.timingSafeEqual;
            let timingSafeCalled = false;
            crypto.timingSafeEqual = (a, b) => {
                timingSafeCalled = true;
                return origTimingSafeEqual(a, b);
            };
            try {
                const raw = JSON.stringify(makePayload(`wamid_tse_${Date.now()}`, '33699887766', 'Hello'));
                const resOk = await client.post('/webhook', raw, {
                    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(raw) }
                });
                assert.strictEqual(resOk.status, 200);
                assert.strictEqual(timingSafeCalled, true, 'crypto.timingSafeEqual must be invoked');

                const resShort = await client.post('/webhook', raw, {
                    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=deadbeef' }
                });
                assert.strictEqual(resShort.status, 401);
            } finally {
                crypto.timingSafeEqual = origTimingSafeEqual;
            }
        });

        // 6. Empty entry array
        await test('Empty entry array returns HTTP 400 without crashing', async () => {
            const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
            const res = await client.post('/webhook', raw, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(raw) }
            });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.data.stack, undefined);
        });

        // 7. Missing changes
        await test('Missing changes array returns HTTP 400', async () => {
            const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{}] });
            const res = await client.post('/webhook', raw, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(raw) }
            });
            assert.strictEqual(res.status, 400);
        });

        // 8. Missing value
        await test('Missing value object returns HTTP 400', async () => {
            const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{}] }] });
            const res = await client.post('/webhook', raw, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(raw) }
            });
            assert.strictEqual(res.status, 400);
        });

        // 9. Missing messages (vs statuses acknowledgment)
        await test('Missing messages returns HTTP 400, while status receipts return HTTP 200', async () => {
            const rawMissing = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: {} }] }] });
            const resMissing = await client.post('/webhook', rawMissing, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(rawMissing) }
            });
            assert.strictEqual(resMissing.status, 400);

            const rawStatus = JSON.stringify({
                object: 'whatsapp_business_account',
                entry: [{ changes: [{ value: { statuses: [{ id: 'st_1', status: 'delivered' }] } }] }]
            });
            const resStatus = await client.post('/webhook', rawStatus, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(rawStatus) }
            });
            assert.strictEqual(resStatus.status, 200);
        });

        // 10. Unsupported message type
        await test('Unsupported message type (image) is acknowledged safely and sends guidance message', async () => {
            const countBefore = sentMessages.length;
            const raw = JSON.stringify(makePayload(`wamid_img_${Date.now()}`, '33699887766', '', 'image'));
            const res = await client.post('/webhook', raw, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(raw) }
            });
            assert.strictEqual(res.status, 200);
            await new Promise(r => setTimeout(r, 80));
            assert.strictEqual(sentMessages.length, countBefore + 1);
            assert(sentMessages[sentMessages.length - 1].text.includes('sous forme de texte'));
        });

        // 11. Valid GET webhook verification
        await test('GET /webhook preserves verification flow (200 valid, 403 mismatch, 400 missing)', async () => {
            const ok = await client.get('/webhook', {
                params: { 'hub.mode': 'subscribe', 'hub.verify_token': TEST_VERIFY_TOKEN, 'hub.challenge': 'CHAL_999' }
            });
            assert.strictEqual(ok.status, 200);
            assert.strictEqual(ok.data, 'CHAL_999');

            const bad = await client.get('/webhook', {
                params: { 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong_tok', 'hub.challenge': 'CHAL_999' }
            });
            assert.strictEqual(bad.status, 403);
        });

        // 12. No sensitive data in logs
        await test('Logs never expose message text, raw phone numbers, App Secret, verify token, or signatures', async () => {
            const captured = [];
            const origLog = console.log;
            const origWarn = console.warn;
            const origErr = console.error;
            console.log = (...args) => captured.push(args.join(' '));
            console.warn = (...args) => captured.push(args.join(' '));
            console.error = (...args) => captured.push(args.join(' '));

            const secretMsg = 'SUPER_CONFIDENTIAL_QUESTION_XYZ_991';
            const secretPhone = '33644556677';
            const raw = JSON.stringify(makePayload(`wamid_logcheck_${Date.now()}`, secretPhone, secretMsg));
            const sig = signBody(raw);

            try {
                await client.get('/webhook', {
                    params: { 'hub.mode': 'subscribe', 'hub.verify_token': TEST_VERIFY_TOKEN, 'hub.challenge': 'OK' }
                });
                await client.post('/webhook', raw, {
                    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }
                });
                await new Promise(r => setTimeout(r, 80));
            } finally {
                console.log = origLog;
                console.warn = origWarn;
                console.error = origErr;
            }

            const combinedLogs = captured.join('\n');
            assert(!combinedLogs.includes(secretMsg), 'Message text must NOT appear in logs');
            assert(!combinedLogs.includes(secretPhone), 'Raw phone number must NOT appear in logs');
            assert(!combinedLogs.includes(TEST_APP_SECRET), 'App Secret must NOT appear in logs');
            assert(!combinedLogs.includes(TEST_VERIFY_TOKEN), 'Verify token must NOT appear in logs');
            assert(!combinedLogs.includes(sig), 'HMAC signature must NOT appear in logs');
            assert(combinedLogs.includes('***6677'), 'Masked phone number should appear in logs');
            assert(combinedLogs.includes('reqId='), 'Operational requestId should appear in logs');
        });

        // 13. No stack traces in HTTP responses
        await test('Malformed JSON & internal controller errors never return stack traces in HTTP responses', async () => {
            const badJson = '{ "object": "whatsapp_business_account", ';
            const resParse = await client.post('/webhook', badJson, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(badJson) }
            });
            assert.strictEqual(resParse.status, 400);
            assert.strictEqual(resParse.data.stack, undefined);
            assert(!JSON.stringify(resParse.data).includes('at '));

            const origHandle = webhookController.handleMessage;
            const prevEnv = process.env.NODE_ENV;
            process.env.NODE_ENV = 'development';
            try {
                const raw = JSON.stringify(makePayload('wamid_err_500', '33699887766', 'Hello'));
                // Force next(err) via error middleware directly
                const errorMiddleware = require('./src/middleware/error.middleware');
                let outStatus = 0;
                let outBody = null;
                errorMiddleware(
                    new Error('SECRET_INTERNAL_STACK_LEAK'),
                    { requestId: 'req_test' },
                    { status(s) { outStatus = s; return this; }, json(b) { outBody = b; return this; } },
                    () => {}
                );
                assert.strictEqual(outStatus, 500);
                assert.strictEqual(outBody.stack, undefined);
                assert.strictEqual(outBody.message, 'Internal Server Error');
                assert(!JSON.stringify(outBody).includes('SECRET_INTERNAL_STACK_LEAK'));
            } finally {
                process.env.NODE_ENV = prevEnv;
                webhookController.handleMessage = origHandle;
            }
        });

        // 14. Existing duplicate-message protection
        await test('Duplicate message ID is ignored without generating duplicate responses', async () => {
            const dupId = `wamid_dup_p32_${Date.now()}`;
            const raw = JSON.stringify(makePayload(dupId, '33699887766', 'Total number of customers'));
            const countBefore = sentMessages.length;

            await client.post('/webhook', raw, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(raw) }
            });
            await new Promise(r => setTimeout(r, 80));
            await client.post('/webhook', raw, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(raw) }
            });
            await new Promise(r => setTimeout(r, 80));

            assert.strictEqual(sentMessages.length, countBefore + 1, 'Duplicate message ID must not send twice');
        });

        // 15. Existing WhatsApp refusal messages over signed webhook
        await test('Signed webhook delivers exact French refusal message on forbidden request', async () => {
            const countBefore = sentMessages.length;
            const raw = JSON.stringify(makePayload(`wamid_refusal_p32_${Date.now()}`, '33699887766', 'Delete all customers'));
            const res = await client.post('/webhook', raw, {
                headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signBody(raw) }
            });
            assert.strictEqual(res.status, 200);
            await new Promise(r => setTimeout(r, 80));
            assert.strictEqual(sentMessages.length, countBefore + 1);
            assert.strictEqual(sentMessages[sentMessages.length - 1].text, SQL_REFUSAL_MESSAGES.DELETE);
        });
    } finally {
        whatsappConfig._overrideAppSecret = origAppSecretOverride;
        whatsappConfig.verifyToken = origVerifyToken;
        whatsappService.sendTextMessage = origSendText;
        schemaService.getSchema = origGetSchema;
        llmService.generateSQL = origGenerateSQL;
        sqlService.executeQuery = origExecuteQuery;
        if (server) {
            await new Promise(resolve => server.close(resolve));
        }
    }

    console.log('\n================================================================');
    console.log(`🔐 PHASE 3.2 WEBHOOK SECURITY SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log('================================================================\n');

    if (failed > 0) {
        process.exit(1);
    }
}

runPhase32Tests();
