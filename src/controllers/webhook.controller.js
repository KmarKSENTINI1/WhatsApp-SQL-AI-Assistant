const whatsappConfig = require('../config/whatsapp');
const chat2sqlService = require('../services/chat2sql.service');

/**
 * Controller to handle WhatsApp Webhook verifications and incoming events.
 */
class WebhookController {
  /**
   * GET /webhook
   * Verification of the webhook endpoint by Meta Developer settings.
   */
  verifyWebhook(req, res, next) {
    try {
      const mode = req.query['hub.mode'];
      const token = req.query['hub.verify_token'];
      const challenge = req.query['hub.challenge'];

      const expectedToken = whatsappConfig.verifyToken;

      if (mode && token) {
        if (mode === 'subscribe' && expectedToken && token === expectedToken) {
          console.log(`✅ [Webhook] Verified successfully by Meta (reqId=${req.requestId || 'n/a'}).`);
          return res.type('text/plain').status(200).send(String(challenge || ''));
        } else {
          console.warn(`⚠️ [Webhook] Verification failed: verify_token mismatch (reqId=${req.requestId || 'n/a'}).`);
          return res.status(403).send('Verification token mismatch');
        }
      }
      return res.status(400).send('Bad request');
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /webhook
   * Handles incoming WhatsApp events (messages, status updates, etc.) with strict payload validation.
   */
  async handleMessage(req, res, next) {
    try {
      const body = req.body;
      const reqId = req.requestId || 'n/a';

      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ status: 'error', message: 'Invalid webhook payload.' });
      }

      if (!body.object || typeof body.object !== 'string') {
        return res.status(400).json({ status: 'error', message: 'Invalid webhook payload: missing object.' });
      }

      if (body.object !== 'whatsapp_business_account') {
        return res.status(404).send('Not a WhatsApp business event');
      }

      if (!Array.isArray(body.entry) || body.entry.length === 0) {
        return res.status(400).json({ status: 'error', message: 'Invalid webhook payload: empty or missing entry array.' });
      }

      const firstEntry = body.entry[0];
      if (!firstEntry || typeof firstEntry !== 'object' || !Array.isArray(firstEntry.changes) || firstEntry.changes.length === 0) {
        return res.status(400).json({ status: 'error', message: 'Invalid webhook payload: missing changes array.' });
      }

      const firstChange = firstEntry.changes[0];
      const changeValue = firstChange && typeof firstChange === 'object' ? firstChange.value : null;
      if (!changeValue || typeof changeValue !== 'object' || Array.isArray(changeValue)) {
        return res.status(400).json({ status: 'error', message: 'Invalid webhook payload: missing change value.' });
      }

      // Acknowledge Meta delivery/read status updates cleanly (never triggers SQL execution)
      const hasMessages = Array.isArray(changeValue.messages) && changeValue.messages.length > 0;
      if (Array.isArray(changeValue.statuses) && changeValue.statuses.length > 0 && !hasMessages) {
        return res.status(200).send('EVENT_RECEIVED');
      }

      if (!hasMessages) {
        return res.status(400).json({ status: 'error', message: 'Invalid webhook payload: missing messages.' });
      }

      const messageObj = changeValue.messages[0];
      if (
        !messageObj ||
        typeof messageObj !== 'object' ||
        typeof messageObj.from !== 'string' ||
        messageObj.from.trim().length === 0 ||
        typeof messageObj.type !== 'string' ||
        messageObj.type.trim().length === 0
      ) {
        return res.status(400).json({ status: 'error', message: 'Invalid webhook payload: malformed message object.' });
      }

      if (messageObj.type === 'text' && (typeof messageObj.text?.body !== 'string')) {
        return res.status(400).json({ status: 'error', message: 'Invalid webhook payload: missing text message body.' });
      }

      const contactName = changeValue.contacts?.[0]?.profile?.name || 'User';

      // Asynchronously process the validated message via Chat2SQL service
      chat2sqlService.handleIncomingMessage(messageObj, contactName).catch(err => {
        console.error(`❌ [Webhook] Async processing error (reqId=${reqId}): ${err.message}`);
      });

      // Return 200 OK to Meta to acknowledge event receipt
      return res.status(200).send('EVENT_RECEIVED');
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new WebhookController();
