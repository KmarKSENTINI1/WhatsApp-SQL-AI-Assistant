/**
 * Configuration for LLM Providers (OpenAI and Gemini).
 */
module.exports = {
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  
  // Default models for Text-to-SQL tasks
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.6-flash',

  // Request timeout and retry limits for Gemini REST calls
  geminiTimeoutMs: parseInt(process.env.GEMINI_TIMEOUT_MS, 10) || 15000,
  geminiMaxRetries: parseInt(process.env.GEMINI_MAX_RETRIES, 10) >= 0
    ? parseInt(process.env.GEMINI_MAX_RETRIES, 10)
    : 1
};