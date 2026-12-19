// Routes pour le Webhook Meta WhatsApp Cloud API
const express = require('express');
const router = express.Router();
const webhookController = require('../controllers/webhook.controller');
const verifyWebhookSignature = require('../middleware/webhook-signature.middleware');

// WhatsApp Webhook validation (GET) and signature-verified message reception (POST)
router.get('/', webhookController.verifyWebhook);
router.post('/', verifyWebhookSignature, webhookController.handleMessage);

module.exports = router;