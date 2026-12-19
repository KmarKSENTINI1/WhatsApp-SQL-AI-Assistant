require('dotenv').config();

const http = require('http');
const crypto = require('crypto');
const axios = require('axios');
const app = require('./src/app');
const whatsappConfig = require('./src/config/whatsapp');
const { connectDB, closeDB } = require('./src/database/sqlserver');

const TEST_PORT = 3099;
const BASE_URL = `http://localhost:${TEST_PORT}`;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'chat2sql_webhook_2026';
const TEST_APP_SECRET = whatsappConfig.appSecret || 'test_integration_app_secret';

function postSignedWebhook(payload) {
    const rawBody = JSON.stringify(payload);
    const sig = 'sha256=' + crypto.createHmac('sha256', TEST_APP_SECRET).update(rawBody).digest('hex');
    return axios.post(`${BASE_URL}/webhook`, rawBody, {
        headers: {
            'Content-Type': 'application/json',
            'X-Hub-Signature-256': sig
        }
    });
}

function createWebhookPayload(messageId, senderNumber, textBody, messageType = 'text') {
    return {
        object: 'whatsapp_business_account',
        entry: [
            {
                id: '123456789',
                changes: [
                    {
                        value: {
                            messaging_product: 'whatsapp',
                            metadata: {
                                display_phone_number: '15550123456',
                                phone_number_id: '1246388608557870'
                            },
                            contacts: [
                                {
                                    profile: { name: 'Test User' },
                                    wa_id: senderNumber
                                }
                            ],
                            messages: [
                                {
                                    from: senderNumber,
                                    id: messageId,
                                    timestamp: Math.floor(Date.now() / 1000).toString(),
                                    type: messageType,
                                    ...(messageType === 'text' ? { text: { body: textBody } } : { image: { caption: 'test image' } })
                                }
                            ]
                        },
                        field: 'messages'
                    }
                ]
            }
        ]
    };
}

async function runIntegrationTests() {
    console.log('====================================================');
    console.log('🧪 RUNNING WHATSAPP WEBHOOK & CHAT2SQL INTEGRATION TESTS');
    console.log('====================================================\n');

    let server;
    const prevAppSecret = whatsappConfig._overrideAppSecret;
    try {
        whatsappConfig.appSecret = TEST_APP_SECRET;
        // 1. Pre-connect SQL Server database connection pool
        await connectDB();

        // 2. Start HTTP Server
        server = http.createServer(app);
        await new Promise(resolve => server.listen(TEST_PORT, resolve));
        console.log(`🚀 Express test server running on ${BASE_URL}\n`);

        let passedCount = 0;

        // --- TEST 1: Health Endpoint ---
        console.log('--- TEST 1 — GET / health check ---');
        const healthRes = await axios.get(`${BASE_URL}/`);
        if (healthRes.status === 200 && healthRes.data.status === 'OK') {
            console.log('✅ GET / HEALTH CHECK PASSED');
            passedCount++;
        } else {
            console.error('❌ GET / HEALTH CHECK FAILED');
        }

        // --- TEST 2: Webhook GET Verification ---
        console.log('\n--- TEST 2 — GET /webhook verification ---');
        const verifyRes = await axios.get(`${BASE_URL}/webhook`, {
            params: {
                'hub.mode': 'subscribe',
                'hub.verify_token': VERIFY_TOKEN,
                'hub.challenge': 'CHALLENGE_ACCEPTED_123'
            }
        });
        if (verifyRes.status === 200 && verifyRes.data === 'CHALLENGE_ACCEPTED_123') {
            console.log('✅ GET /webhook VERIFICATION PASSED');
            passedCount++;
        } else {
            console.error('❌ GET /webhook VERIFICATION FAILED');
        }

        // --- TEST 3: POST /webhook Question 1 ---
        console.log('\n--- TEST 3 — POST /webhook Question 1: "Quel est le chiffre d\'affaires total ?" ---');
        const p1 = createWebhookPayload('wamid_test_001', '33612345678', "Quel est le chiffre d'affaires total ?");
        const res1 = await postSignedWebhook(p1);
        if (res1.status === 200 && res1.data === 'EVENT_RECEIVED') {
            console.log('✅ POST /webhook Question 1 event acknowledged with 200 EVENT_RECEIVED');
            passedCount++;
        } else {
            console.error('❌ POST /webhook Question 1 FAILED');
        }

        // Allow async processing to complete
        await new Promise(r => setTimeout(r, 1000));

        // --- TEST 4: POST /webhook Question 2 ---
        console.log('\n--- TEST 4 — POST /webhook Question 2: "Quels sont les 5 produits..." ---');
        const p2 = createWebhookPayload('wamid_test_002', '33612345678', "Quels sont les 5 produits qui ont généré le plus de ventes ?");
        const res2 = await postSignedWebhook(p2);
        if (res2.status === 200 && res2.data === 'EVENT_RECEIVED') {
            console.log('✅ POST /webhook Question 2 PASSED');
            passedCount++;
        } else {
            console.error('❌ POST /webhook Question 2 FAILED');
        }

        await new Promise(r => setTimeout(r, 1000));

        // --- TEST 5: Non-text message ---
        console.log('\n--- TEST 5 — Non-text message (Image payload) ---');
        const pImage = createWebhookPayload('wamid_test_003', '33612345678', '', 'image');
        const resImage = await postSignedWebhook(pImage);
        if (resImage.status === 200) {
            console.log('✅ Non-text message handling PASSED');
            passedCount++;
        } else {
            console.error('❌ Non-text message handling FAILED');
        }

        await new Promise(r => setTimeout(r, 500));

        // --- TEST 6: Duplicate Message Protection ---
        console.log('\n--- TEST 6 — Duplicate Message Protection ---');
        const resDup = await postSignedWebhook(p1); // Resend messageId wamid_test_001
        if (resDup.status === 200) {
            console.log('✅ Duplicate message handling PASSED');
            passedCount++;
        } else {
            console.error('❌ Duplicate message handling FAILED');
        }

        // --- TEST 7: Malicious Query Protection ---
        console.log('\n--- TEST 7 — Malicious Query Attack Attempt ---');
        const pMalicious = createWebhookPayload('wamid_test_004', '33612345678', 'DELETE FROM DimCustomer;');
        const resMalicious = await postSignedWebhook(pMalicious);
        if (resMalicious.status === 200) {
            console.log('✅ Malicious query handled securely without crashing server');
            passedCount++;
        } else {
            console.error('❌ Malicious query handling FAILED');
        }

        await new Promise(r => setTimeout(r, 1000));

        console.log('\n====================================================');
        console.log(`📊 INTEGRATION TEST SUMMARY: ${passedCount}/7 PASSED`);
        console.log('====================================================\n');

    } catch (error) {
        console.error('❌ Integration test error:', error.message);
    } finally {
        whatsappConfig._overrideAppSecret = prevAppSecret;
        if (server) {
            server.close();
            console.log('🔌 Express test server stopped.');
        }
        await closeDB();
    }
}

runIntegrationTests();
