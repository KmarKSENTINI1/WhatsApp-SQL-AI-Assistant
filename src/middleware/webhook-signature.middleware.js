const crypto = require('crypto');
const whatsappConfig = require('../config/whatsapp');

/**
 * Verifies Meta WhatsApp Cloud API webhook authenticity via X-Hub-Signature-256
 * using HMAC-SHA256 over the exact raw HTTP request body bytes and timingSafeEqual.
 */
function verifyWebhookSignature(req, res, next) {
    const appSecret = whatsappConfig.appSecret;

    if (!appSecret || typeof appSecret !== 'string' || appSecret.trim().length === 0) {
        console.error(`❌ [Webhook Security] Meta App Secret is not configured (reqId=${req.requestId || 'n/a'}).`);
        return res.status(500).json({
            status: 'error',
            message: 'Webhook signature verification is not configured.'
        });
    }

    const signatureHeader = req.get('X-Hub-Signature-256');
    if (!signatureHeader || typeof signatureHeader !== 'string') {
        console.warn(`⚠️ [Webhook Security] Missing X-Hub-Signature-256 header (reqId=${req.requestId || 'n/a'}).`);
        return res.status(401).json({
            status: 'error',
            message: 'Missing webhook signature.'
        });
    }

    const match = /^sha256=([0-9a-f]{64})$/i.exec(signatureHeader.trim());
    if (!match) {
        console.warn(`⚠️ [Webhook Security] Malformed X-Hub-Signature-256 header (reqId=${req.requestId || 'n/a'}).`);
        return res.status(401).json({
            status: 'error',
            message: 'Invalid webhook signature.'
        });
    }

    if (!Buffer.isBuffer(req.rawBody)) {
        console.warn(`⚠️ [Webhook Security] Missing raw request body for signature check (reqId=${req.requestId || 'n/a'}).`);
        return res.status(400).json({
            status: 'error',
            message: 'Invalid webhook payload.'
        });
    }

    const expectedDigest = crypto
        .createHmac('sha256', appSecret)
        .update(req.rawBody)
        .digest();
    const providedDigest = Buffer.from(match[1], 'hex');

    if (
        expectedDigest.length !== providedDigest.length ||
        !crypto.timingSafeEqual(expectedDigest, providedDigest)
    ) {
        console.warn(`⚠️ [Webhook Security] Invalid X-Hub-Signature-256 signature (reqId=${req.requestId || 'n/a'}).`);
        return res.status(403).json({
            status: 'error',
            message: 'Invalid webhook signature.'
        });
    }

    return next();
}

module.exports = verifyWebhookSignature;

