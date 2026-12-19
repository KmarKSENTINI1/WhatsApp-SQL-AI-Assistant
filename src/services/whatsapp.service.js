const axios = require('axios');
const whatsappConfig = require('../config/whatsapp');

/**
 * Service handling outbound communications with the Meta WhatsApp Cloud API.
 */
class WhatsAppService {
  _maskPhone(phone) {
    if (!phone || typeof phone !== 'string') return '***';
    const trimmed = phone.trim();
    if (trimmed.length <= 4) return '***';
    return `***${trimmed.slice(-4)}`;
  }

  /**
   * Sends a simple text message to a specific WhatsApp number.
   * @param {string} to Recipient's phone number (with country code, e.g. "33612345678")
   * @param {string} text Message content
   * @returns {Promise<Object>} Axios response data or simulation payload
   */
  async sendTextMessage(to, text) {
    const { baseUrl, apiVersion, phoneNumberId, accessToken } = whatsappConfig;

    if (!accessToken || !phoneNumberId) {
      console.warn('⚠️ WhatsApp API Access Token or Phone Number ID is missing in configuration. Simulating message.');
      return { success: false, mock: true, simulated: true, message: 'Message simulated (missing tokens)' };
    }

    const url = `${baseUrl}/${apiVersion}/${phoneNumberId}/messages`;

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: to,
      type: 'text',
      text: {
        preview_url: false,
        body: text
      }
    };

    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${accessToken}`
    };

    try {
      console.log(`📤 Sending WhatsApp message to ${this._maskPhone(to)}...`);
      const response = await axios.post(url, payload, { headers, timeout: 10000 });
      console.log(`✅ WhatsApp message sent successfully. Message ID: ${response.data?.messages?.[0]?.id || 'n/a'}`);
      return { success: true, ...response.data };
    } catch (error) {
      const detail = error.response && error.response.data ? JSON.stringify(error.response.data.error || error.response.data) : error.message;
      console.error(`❌ WhatsApp API text delivery failed: ${detail}`);
      // Return failure payload so caller can log accurately without crashing
      return { success: false, mock: true, error: detail, simulatedText: text };
    }
  }

  /**
   * Uploads a PNG image to Meta and sends it to a WhatsApp user.
   * @param {string} to Recipient WhatsApp number
   * @param {string} imagePath Absolute path to the PNG file
   * @param {string} caption Optional image caption
   */
  async sendImageMessage(to, imagePath, caption = '') {
    const fs = require('fs');
    const FormData = require('form-data');
    const { baseUrl, apiVersion, phoneNumberId, accessToken } = whatsappConfig;

    if (!accessToken || !phoneNumberId) {
      throw new Error('WhatsApp access token or phone number ID is missing.');
    }

    if (!fs.existsSync(imagePath)) {
      throw new Error(`Image file not found: ${imagePath}`);
    }

    const uploadUrl = `${baseUrl}/${apiVersion}/${phoneNumberId}/media`;

    try {
      // 1. Upload the PNG to Meta
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', 'image/png');
      form.append('file', fs.createReadStream(imagePath), {
        filename: 'chart.png',
        contentType: 'image/png'
      });

      const uploadResponse = await axios.post(uploadUrl, form, {
        headers: {
          ...form.getHeaders(),
          Authorization: `Bearer ${accessToken}`
        },
        timeout: 30000
      });

      const mediaId = uploadResponse.data.id;

      if (!mediaId) {
        throw new Error('Meta did not return a media ID.');
      }

      // 2. Send the uploaded image to WhatsApp
      const messageUrl = `${baseUrl}/${apiVersion}/${phoneNumberId}/messages`;

      const payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'image',
        image: {
          id: mediaId,
          ...(caption ? { caption } : {})
        }
      };

      const response = await axios.post(messageUrl, payload, {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`
        },
        timeout: 15000
      });

      console.log(
        `✅ WhatsApp image sent successfully. Message ID: ${response.data.messages?.[0]?.id}`
      );

      return { success: true, ...response.data };
    } catch (error) {
      const detail = error.response?.data
        ? JSON.stringify(error.response.data)
        : error.message;

      console.error(`❌ Failed to send WhatsApp image: ${detail}`);
      throw new Error(`WhatsApp image sending failed: ${detail}`);
    }
  }

}

module.exports = new WhatsAppService();