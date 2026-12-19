module.exports = {
  verifyToken: process.env.VERIFY_TOKEN,
  accessToken: process.env.ACCESS_TOKEN,
  phoneNumberId: process.env.PHONE_NUMBER_ID,
  businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,
  get appSecret() {
    if (this._overrideAppSecret !== undefined) {
      return this._overrideAppSecret;
    }
    return process.env.META_APP_SECRET || process.env.WHATSAPP_APP_SECRET || process.env.APP_SECRET || '';
  },
  set appSecret(val) {
    this._overrideAppSecret = val;
  },
  apiVersion: 'v26.0', // Standard Meta Graph API version
  baseUrl: 'https://graph.facebook.com'
};
