const { OpenAI } = require('openai');
const axios = require('axios');
const llmConfig = require('../config/llm');

/**
 * Service handling direct API interactions with LLM providers (OpenAI / Gemini).
 */
class LLMService {
    constructor() {
        this.openai = null;
        if (llmConfig.openaiApiKey && llmConfig.openaiApiKey.trim().length > 0) {
            this.openai = new OpenAI({ apiKey: llmConfig.openaiApiKey });
        }
    }

    /**
     * Generates a SQL query string from a natural language question using an LLM provider.
     * @param {string} systemPrompt - Complete system prompt with schema and rules.
     * @param {string} userQuestion - The user's question in natural language.
     * @returns {Promise<string>} Generated SQL query string.
     */

    async generateSQL(systemPrompt, userQuestion) {
        // 1. OpenAI si configuré
        if (this.openai) {
            try {
                return await this._generateWithOpenAI(systemPrompt, userQuestion);
            } catch (error) {
                console.warn('[LLM] OpenAI indisponible. Utilisation du fallback local.');
                return this._generateFallbackSQL(userQuestion);
            }
        }

        // 2. Gemini si configuré
        if (llmConfig.geminiApiKey && llmConfig.geminiApiKey.trim().length > 0) {
            try {
                return await this._generateWithGemini(systemPrompt, userQuestion);
            } catch (error) {
                console.warn('[LLM] Gemini indisponible. Utilisation du fallback local.');
                return this._generateFallbackSQL(userQuestion);
            }
        }

        // 3. Aucun fournisseur disponible
        return this._generateFallbackSQL(userQuestion);
    }

    /**
     * Call OpenAI Chat Completion API.
     */
    async _generateWithOpenAI(systemPrompt, userQuestion) {
        try {
            console.log(`🤖 Calling OpenAI (${llmConfig.openaiModel}) for SQL generation...`);
            const completion = await this.openai.chat.completions.create({
                model: llmConfig.openaiModel,
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userQuestion }
                ],
                temperature: 0.1,
                max_tokens: 1000
            });

            const text = completion.choices[0].message.content;
            return this._cleanSQLResponse(text);
        } catch (error) {
            console.error('❌ OpenAI API Error:', error.message);
            throw new Error(`OpenAI service error: ${error.message}`);
        }
    }

    /**
     * Call Gemini REST API via axios with retry logic and backoff for 503/429 rate limits.
     */
    async _generateWithGemini(systemPrompt, userQuestion, retries = 3) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${llmConfig.geminiModel}:generateContent?key=${llmConfig.geminiApiKey}`;

        const payload = {
            contents: [
                {
                    role: 'user',
                    parts: [
                        { text: `${systemPrompt}\n\nUSER QUESTION: ${userQuestion}` }
                    ]
                }
            ],
            generationConfig: {
                temperature: 0.1
            }
        };

        for (let attempt = 0; attempt <= retries; attempt++) {
            try {
                console.log(`🤖 Calling Gemini (${llmConfig.geminiModel}) for SQL generation...`);
                const response = await axios.post(url, payload, { timeout: 60000 });
                const text = response.data.candidates[0].content.parts[0].text;
                return this._cleanSQLResponse(text);
            } catch (error) {
                const status = error.response ? error.response.status : null;
                if ((status === 503 || status === 429) && attempt < retries) {
                    const delay = (attempt + 1) * 12000;
                    console.warn(`⚠️ Gemini API rate limit / busy (${status}). Retrying in ${delay / 1000}s (attempt ${attempt + 1}/${retries})...`);
                    await new Promise(r => setTimeout(r, delay));
                    continue;
                }
                console.error('❌ Gemini API Error:', error.response ? error.response.data : error.message);
                throw new Error(`Gemini service error: ${error.message}`);
            }
        }
    }

    /**
     * Offline schema-aware fallback for testing when API keys are not supplied.
     */
    _generateFallbackSQL(userQuestion) {
        const q = userQuestion.toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[’']/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();

        if (
            q.includes('chiffre d affaires total') ||
            q.includes('chiffre affaires total') ||
            q.includes('ca total') ||
            q.includes('ventes totales')
        ) {
            return 'SELECT SUM(SalesAmount) AS TotalSales FROM FactInternetSales;';
        }
        if (q.includes('5 produits') || q.includes('plus de ventes') || q.includes('top 5')) {
            return 'SELECT TOP 5 p.EnglishProductName AS ProductName, SUM(f.SalesAmount) AS TotalSales FROM FactInternetSales f JOIN DimProduct p ON f.ProductKey = p.ProductKey GROUP BY p.EnglishProductName ORDER BY TotalSales DESC;';
        }
        if (q.includes('année') || q.includes('annee') || q.includes('par an')) {
            return 'SELECT d.CalendarYear AS SalesYear, SUM(f.SalesAmount) AS TotalSales FROM FactInternetSales f JOIN DimDate d ON f.OrderDateKey = d.DateKey GROUP BY d.CalendarYear ORDER BY SalesYear ASC;';
        }
        if (q.includes('catégorie') || q.includes('categorie')) {
            return 'SELECT c.EnglishProductCategoryName AS CategoryName, SUM(f.SalesAmount) AS TotalSales FROM FactInternetSales f JOIN DimProduct p ON f.ProductKey = p.ProductKey JOIN DimProductSubcategory s ON p.ProductSubcategoryKey = s.ProductSubcategoryKey JOIN DimProductCategory c ON s.ProductCategoryKey = c.ProductCategoryKey GROUP BY c.EnglishProductCategoryName ORDER BY TotalSales DESC;';
        }

        if (q.includes('client') || q.includes('achats') || q.includes('commandes')) {
            return 'SELECT TOP 1 c.CustomerKey, c.FirstName, c.LastName, COUNT(DISTINCT f.SalesOrderNumber) AS NombreAchats FROM FactInternetSales f JOIN DimCustomer c ON f.CustomerKey = c.CustomerKey GROUP BY c.CustomerKey, c.FirstName, c.LastName ORDER BY NombreAchats DESC;';
        }

        return 'CANNOT_ANSWER';
    }

    /**
     * Cleans markdown blocks (```sql ... ```) from LLM output.
     */
    _cleanSQLResponse(text) {
        if (!text) return '';
        let cleaned = text.trim();

        if (cleaned.startsWith('```sql')) {
            cleaned = cleaned.substring(6);
        } else if (cleaned.startsWith('```')) {
            cleaned = cleaned.substring(3);
        }

        if (cleaned.endsWith('```')) {
            cleaned = cleaned.substring(0, cleaned.length - 3);
        }

        return cleaned.trim();
    }
}

module.exports = new LLMService();