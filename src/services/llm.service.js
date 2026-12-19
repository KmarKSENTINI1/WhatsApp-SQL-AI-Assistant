const { OpenAI } = require('openai');
const axios = require('axios');
const llmConfig = require('../config/llm');
const { classifySQLForLog, sanitizeLogMessage } = require('../utils/log-sanitizer');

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

    async generateSQL(systemPrompt, userQuestion, sessionContext = null) {
        let sql;

        // 1. OpenAI si configuré
        if (this.openai) {
            try {
                sql = await this._generateWithOpenAI(systemPrompt, userQuestion);
                const meta = classifySQLForLog(sql);
                console.log(`[LLM] Selected provider: OpenAI (${llmConfig.openaiModel})`);
                console.log(`[LLM] SQL classified (category=${meta.category}, length=${meta.length}, joins=${meta.hasJoin}, groupBy=${meta.hasGroupBy})`);
                return sql;
            } catch (error) {
                console.warn('[LLM] OpenAI unavailable, trying next provider.');
            }
        }

        // 2. Gemini si configuré
        if (llmConfig.geminiApiKey && llmConfig.geminiApiKey.trim().length > 0) {
            try {
                sql = await this._generateWithGemini(systemPrompt, userQuestion);
                const meta = classifySQLForLog(sql);
                console.log(`[LLM] Selected provider: Gemini (${llmConfig.geminiModel})`);
                console.log(`[LLM] SQL classified (category=${meta.category}, length=${meta.length}, joins=${meta.hasJoin}, groupBy=${meta.hasGroupBy})`);
                return sql;
            } catch (error) {
                console.warn(`[LLM] Gemini unavailable (${sanitizeLogMessage(error.message)}). Falling back to local SQL generator.`);
                sql = this._generateFallbackSQL(userQuestion, sessionContext);
                const meta = classifySQLForLog(sql);
                console.log('[LLM] Selected provider: Local Fallback');
                console.log(`[LLM] SQL classified (category=${meta.category}, length=${meta.length}, joins=${meta.hasJoin}, groupBy=${meta.hasGroupBy})`);
                return sql;
            }
        }

        // 3. Aucun fournisseur disponible
        sql = this._generateFallbackSQL(userQuestion, sessionContext);
        const meta = classifySQLForLog(sql);
        console.log('[LLM] Selected provider: Local Fallback');
        console.log(`[LLM] SQL classified (category=${meta.category}, length=${meta.length}, joins=${meta.hasJoin}, groupBy=${meta.hasGroupBy})`);
        return sql;
    }

    /**
     * Evaluates a single isolated provider ('gemini' or 'fallback') without silently
     * mixing fallback output into Gemini evaluation results.
     */
    async evaluateWithProvider(providerName, systemPrompt, userQuestion, sessionContext = null) {
        const start = Date.now();
        if (providerName === 'gemini') {
            if (!llmConfig.geminiApiKey || llmConfig.geminiApiKey.trim().length === 0) {
                return {
                    providerRequested: 'gemini',
                    providerUsed: null,
                    available: false,
                    fallbackActivated: false,
                    quotaExceeded: false,
                    sql: null,
                    error: 'GEMINI_API_KEY is not configured',
                    durationMs: Date.now() - start
                };
            }

            try {
                const sql = await this._generateWithGemini(systemPrompt, userQuestion);
                return {
                    providerRequested: 'gemini',
                    providerUsed: 'gemini',
                    available: true,
                    fallbackActivated: false,
                    quotaExceeded: false,
                    sql,
                    error: null,
                    durationMs: Date.now() - start
                };
            } catch (error) {
                const safeErr = sanitizeLogMessage(error?.message || 'Gemini unavailable');
                return {
                    providerRequested: 'gemini',
                    providerUsed: null,
                    available: false,
                    fallbackActivated: true,
                    quotaExceeded: /429|quota|resource exhausted/i.test(safeErr),
                    sql: null,
                    error: safeErr,
                    durationMs: Date.now() - start
                };
            }
        }

        if (providerName === 'fallback') {
            const sql = this._generateFallbackSQL(userQuestion, sessionContext);
            return {
                providerRequested: 'fallback',
                providerUsed: 'local_fallback',
                available: true,
                fallbackActivated: false,
                quotaExceeded: false,
                sql,
                error: null,
                durationMs: Date.now() - start
            };
        }

        throw new Error(`Unsupported evaluation provider: ${providerName}`);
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
            const safeMsg = sanitizeLogMessage(error?.message);
            console.error('❌ OpenAI API Error:', safeMsg);
            throw new Error(`OpenAI service error: ${safeMsg}`);
        }
    }

    /**
     * Call Gemini REST API via axios with bounded timeout and minimal transient retry for 429/503.
     */
    async _generateWithGemini(systemPrompt, userQuestion, retries = llmConfig.geminiMaxRetries) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${llmConfig.geminiModel}:generateContent?key=${llmConfig.geminiApiKey}`;
        const timeoutMs = llmConfig.geminiTimeoutMs || 15000;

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
                console.log(`🤖 Calling Gemini (${llmConfig.geminiModel}, timeout=${timeoutMs}ms) for SQL generation...`);
                const response = await axios.post(url, payload, { timeout: timeoutMs });
                const text = response?.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (!text || typeof text !== 'string') {
                    throw new Error('Gemini returned an empty response');
                }
                return this._cleanSQLResponse(text);
            } catch (error) {
                const status = error.response ? error.response.status : null;
                const isTimeout = error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' || /timeout/i.test(error.message || '');
                const isRetryableStatus = status === 429 || status === 503;

                if (!isTimeout && isRetryableStatus && attempt < retries) {
                    const delay = 1000 * (attempt + 1);
                    console.warn(`⚠️ Gemini API rate limit / busy (${status}). Retrying in ${delay}ms (attempt ${attempt + 1}/${retries})...`);
                    await new Promise(r => setTimeout(r, delay));
                    continue;
                }

                const safeDetail = sanitizeLogMessage(error.response?.data?.error?.message || error.message);
                console.error(`❌ Gemini API Error (${status || error.code || 'unknown'}): ${safeDetail}`);
                throw new Error(`Gemini service error: ${safeDetail}`);
            }
        }
    }

    /**
     * Offline schema-aware fallback for testing or LLM outage.
     * Specific grouped/analytical patterns strictly take priority over global aggregations.
     */
    _generateFallbackSQL(userQuestion, sessionContext = null) {
        if (!userQuestion || typeof userQuestion !== 'string') {
            return 'CANNOT_ANSWER';
        }

        const normalizeText = (text) => text
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[’']/g, ' ')
            .replace(/[?!.,;:]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();

        const q = normalizeText(userQuestion);

        // 0. Reject clearly unsupported / future-forecasting / ambiguous requests before pattern matching
        if (
            /\b(prevu|prevue|prevision|previsions|forecast|forecasts|predict|prediction|annee prochaine|next year|satisfaction|nps)\b/.test(q) ||
            /^(montre moi les donnees|show me the data|donne les donnees|affiche les donnees)$/.test(q)
        ) {
            return 'CANNOT_ANSWER';
        }

        const hasGrouping = /\b(par|by|per|each|chaque|repartition|repartis|breakdown|grouped by|group them by|grouper par|regrouper par|groupe le par|groupe les par)\b/.test(q);
        const sortOrder = /(du plus faible au plus eleve|lowest to highest|croissant|ascending|\basc\b)/.test(q)
            ? 'ASC'
            : 'DESC';

        let isCustomerTopic = /\b(client|clients|customer|customers)\b/.test(q);
        const isResellerTopic = /\b(revendeur|revendeurs|reseller|resellers|b2b)\b/.test(q);
        const isPromotionDim = /\b(promotion|promotions|promo|remise|remises|discount|discounts)\b/.test(q);
        const isCurrencyDim = /\b(devise|devises|currency|currencies)\b/.test(q);
        const isSubcategoryDim = /(sous[- ]categorie|sous[- ]categories|sub[- ]?categor)/.test(q);
        const isCategoryDim = !isSubcategoryDim && !isPromotionDim && /\b(categorie|categories|category)\b/.test(q);
        const isTerritoryGroup = /\b(groupe de territoire|groupes de territoire|territory group|territory groups)\b/.test(q);
        const isTerritoryDim = !isTerritoryGroup && /\b(territoire|territoires|territory|territories|region|regions)\b/.test(q);
        const isCountryDim = /\b(pays|country|countries)\b/.test(q);
        const isCityDim = /\b(ville|villes|city|cities)\b/.test(q);
        const isMonthDim = /\b(mois|month|months|mensuel|mensuelle|mensuelles|monthly)\b/.test(q);
        const isYearDim = /\b(annee|annees|year|years|annuel|annuelle|annuelles)\b/.test(q) || q.includes('par an');
        const yearFilterMatch = q.match(/\b(201[0-4])\b/);
        const specificYear = yearFilterMatch ? parseInt(yearFilterMatch[1], 10) : null;

        const qForRevenue = q.replace(/\bsales territor(?:y|ies)\b/g, 'territory');
        let isRevenueTopic = /(chiffre d affaires|chiffre affaires|\bca\b|revenu|revenue|ventes|sales)/.test(qForRevenue);
        const isProductTopic = /\b(produit|produits|product|products|catalogue|catalog)\b/.test(q);
        const isQuantityTopic = /\b(quantite|quantites|quantity|units)\b/.test(q);
        const isOrderTopic = /\b(commande|commandes|order|orders|ligne|lignes|line|lines)\b/.test(q);
        const isPriceTopic = /\b(prix|price)\b/.test(q);
        const isCountTopic = /\b(combien|nombre|count|compte|how many|total de|total des)\b/.test(q);
        const isListIntent = /^(liste|list|affiche|show|donne)\b/.test(q);
        const isColorDim = /\b(couleur|couleurs|color|colors)\b/.test(q);
        const isGenderDim = /\b(genre|sexe|gender)\b/.test(q);
        const isHouseOwnerDim = /\b(maison|proprietaire|house|homeowner|own a house)\b/.test(q);
        const isBusinessTypeDim = /(type d entreprise|types d entreprises|type d activite|business type)/.test(q);
        const isLeftJoinIntent = /(en incluant|incluant|sans categorie|zero sales|with zero|including|uncategorized|all promotions)/.test(q);

        // Parse HAVING numeric thresholds such as "> 1 000 000", "more than 2 000", "au moins 20"
        const parseHavingThreshold = () => {
            const gteMatch = q.match(/\b(?:au moins|at least|>=)\s*(\d+(?:\s+\d{3})*|\d+)\b/);
            if (gteMatch) {
                return { op: '>=', value: parseInt(gteMatch[1].replace(/\s+/g, ''), 10) };
            }
            const gtMatch = q.match(/\b(?:superieur a|superieurs a|plus de|more than|greater than|>)\s*(\d+(?:\s+\d{3})*|\d+)\b/);
            if (gtMatch) {
                return { op: '>', value: parseInt(gtMatch[1].replace(/\s+/g, ''), 10) };
            }
            return null;
        };
        const havingThreshold = parseHavingThreshold();

        // If user asks a contextual follow-up (e.g., "Group them by year" / "By territory")
        // without repeating the entity/metric, infer the topic strictly from this user's session history.
        if (
            !isCustomerTopic &&
            !isRevenueTopic &&
            !isResellerTopic &&
            !isProductTopic &&
            !isOrderTopic &&
            !isQuantityTopic &&
            !isListIntent &&
            hasGrouping &&
            sessionContext &&
            Array.isArray(sessionContext.history)
        ) {
            const priorUserMsgs = sessionContext.history
                .filter(entry => entry && entry.role === 'user' && typeof entry.content === 'string')
                .map(entry => normalizeText(entry.content));
            for (let idx = priorUserMsgs.length - 1; idx >= 0; idx--) {
                const prev = priorUserMsgs[idx];
                if (/\b(client|clients|customer|customers)\b/.test(prev)) {
                    isCustomerTopic = true;
                    break;
                }
                if (/(chiffre d affaires|chiffre affaires|\bca\b|revenu|revenue|ventes|sales)/.test(prev)) {
                    isRevenueTopic = true;
                    break;
                }
            }
        }

        // Reject ambiguous grouping queries with no clear measure or action (e.g., "Show me the breakdown by category.")
        const hasAnyMeasureOrEntity =
            isCustomerTopic || isRevenueTopic || isResellerTopic || isProductTopic ||
            isQuantityTopic || isOrderTopic || isPriceTopic || isCountTopic ||
            isPromotionDim || isCurrencyDim || isColorDim || isGenderDim || isHouseOwnerDim || isBusinessTypeDim;
        if (hasGrouping && !hasAnyMeasureOrEntity) {
            return 'CANNOT_ANSWER';
        }

        // 0b. Reseller B2B analysis (FactResellerSales / DimReseller)
        if (isResellerTopic) {
            if (isBusinessTypeDim && !isRevenueTopic && !isCountTopic) {
                return `
                    SELECT DISTINCT BusinessType
                    FROM DimReseller;
                `;
            }
            if (isCountryDim && isRevenueTopic) {
                return `
                    SELECT
                        g.EnglishCountryRegionName AS CountryName,
                        SUM(f.SalesAmount) AS TotalResellerSales
                    FROM FactResellerSales f
                    JOIN DimReseller r ON f.ResellerKey = r.ResellerKey
                    JOIN DimGeography g ON r.GeographyKey = g.GeographyKey
                    GROUP BY g.EnglishCountryRegionName
                    ORDER BY TotalResellerSales ${sortOrder};
                `;
            }
            if (isBusinessTypeDim && isRevenueTopic) {
                return `
                    SELECT
                        r.BusinessType AS BusinessType,
                        SUM(f.SalesAmount) AS TotalResellerSales
                    FROM FactResellerSales f
                    JOIN DimReseller r ON f.ResellerKey = r.ResellerKey
                    GROUP BY r.BusinessType
                    ORDER BY TotalResellerSales ${sortOrder};
                `;
            }
            if (/\btop\s+-?\d+\b/.test(q) || /\b-?\d+\s+(?:meilleurs?\s+)?revendeurs?\b/.test(q)) {
                const topN = this._extractSafeTopN(q, 'revendeurs?', 5, 100);
                if (topN === null) return 'CANNOT_ANSWER';
                return `
                    SELECT TOP ${topN}
                        r.ResellerName AS ResellerName,
                        SUM(f.SalesAmount) AS TotalResellerSales
                    FROM FactResellerSales f
                    JOIN DimReseller r ON f.ResellerKey = r.ResellerKey
                    GROUP BY r.ResellerName
                    ORDER BY TotalResellerSales DESC;
                `;
            }
            if (specificYear && !hasGrouping) {
                return `
                    SELECT SUM(f.SalesAmount) AS TotalResellerSales
                    FROM FactResellerSales f
                    JOIN DimDate d ON f.OrderDateKey = d.DateKey
                    WHERE d.CalendarYear = ${specificYear};
                `;
            }
            if (isYearDim) {
                return `
                    SELECT
                        d.CalendarYear AS SalesYear,
                        SUM(f.SalesAmount) AS TotalResellerSales
                    FROM FactResellerSales f
                    JOIN DimDate d ON f.OrderDateKey = d.DateKey
                    GROUP BY d.CalendarYear
                    ORDER BY SalesYear ASC;
                `;
            }
            if (isCountTopic && !hasGrouping) {
                return `
                    SELECT COUNT(*) AS TotalResellers
                    FROM DimReseller;
                `;
            }
            if (isRevenueTopic) {
                return `
                    SELECT SUM(SalesAmount) AS TotalResellerSales
                    FROM FactResellerSales;
                `;
            }
        }

        // 0c. Promotion analysis (DimPromotion + FactInternetSales)
        if (isPromotionDim) {
            if (isLeftJoinIntent) {
                return `
                    SELECT
                        pr.EnglishPromotionName AS PromotionName,
                        COALESCE(SUM(f.SalesAmount), 0) AS TotalSales
                    FROM DimPromotion pr
                    LEFT JOIN FactInternetSales f ON pr.PromotionKey = f.PromotionKey
                    GROUP BY pr.EnglishPromotionName
                    ORDER BY TotalSales DESC;
                `;
            }
            if (/\b(remise|remises|discount|discounts)\b/.test(q) && /\b(categorie|category)\b/.test(q)) {
                return `
                    SELECT
                        pr.EnglishPromotionCategory AS PromotionCategory,
                        SUM(f.DiscountAmount) AS TotalDiscount
                    FROM FactInternetSales f
                    JOIN DimPromotion pr ON f.PromotionKey = pr.PromotionKey
                    GROUP BY pr.EnglishPromotionCategory
                    ORDER BY TotalDiscount DESC;
                `;
            }
            if (/\btype\b/.test(q)) {
                return `
                    SELECT
                        pr.EnglishPromotionType AS PromotionType,
                        SUM(f.SalesAmount) AS TotalSales
                    FROM FactInternetSales f
                    JOIN DimPromotion pr ON f.PromotionKey = pr.PromotionKey
                    GROUP BY pr.EnglishPromotionType
                    ORDER BY TotalSales DESC;
                `;
            }
        }

        // 0d. Currency analysis (DimCurrency + FactInternetSales)
        if (isCurrencyDim) {
            if (isCountTopic || isOrderTopic) {
                return `
                    SELECT
                        cur.CurrencyAlternateKey AS CurrencyCode,
                        COUNT(*) AS LineCount
                    FROM FactInternetSales f
                    JOIN DimCurrency cur ON f.CurrencyKey = cur.CurrencyKey
                    GROUP BY cur.CurrencyAlternateKey
                    ORDER BY LineCount DESC;
                `;
            }
            return `
                SELECT
                    cur.CurrencyAlternateKey AS CurrencyCode,
                    cur.CurrencyName AS CurrencyName,
                    SUM(f.SalesAmount) AS TotalSales
                FROM FactInternetSales f
                JOIN DimCurrency cur ON f.CurrencyKey = cur.CurrencyKey
                GROUP BY cur.CurrencyAlternateKey, cur.CurrencyName
                ORDER BY TotalSales DESC;
            `;
        }

        // 1. Customer segmentation, geography, cities, territory groups & territories
        if (isCustomerTopic && isCityDim) {
            let topClause = '';
            if (/\btop\s+-?\d+\b/.test(q)) {
                const topN = this._extractSafeTopN(q, 'villes?|cities?', 5, 100);
                if (topN === null) return 'CANNOT_ANSWER';
                topClause = `TOP ${topN} `;
            }
            return `
                SELECT ${topClause}
                    g.City AS CityName,
                    COUNT(*) AS CustomerCount
                FROM DimCustomer c
                JOIN DimGeography g ON c.GeographyKey = g.GeographyKey
                GROUP BY g.City
                ORDER BY CustomerCount DESC;
            `;
        }

        if (isCustomerTopic && isTerritoryGroup) {
            return `
                SELECT
                    t.SalesTerritoryGroup AS TerritoryGroup,
                    COUNT(*) AS CustomerCount
                FROM DimCustomer c
                JOIN DimGeography g ON c.GeographyKey = g.GeographyKey
                JOIN DimSalesTerritory t ON g.SalesTerritoryKey = t.SalesTerritoryKey
                GROUP BY t.SalesTerritoryGroup
                ORDER BY CustomerCount DESC;
            `;
        }

        if (isCustomerTopic && isGenderDim) {
            return `
                SELECT Gender, COUNT(*) AS CustomerCount
                FROM DimCustomer
                GROUP BY Gender
                ORDER BY CustomerCount DESC;
            `;
        }

        if (isCustomerTopic && isHouseOwnerDim) {
            return `
                SELECT HouseOwnerFlag, COUNT(*) AS CustomerCount
                FROM DimCustomer
                GROUP BY HouseOwnerFlag
                ORDER BY HouseOwnerFlag DESC;
            `;
        }

        if (isCustomerTopic && isTerritoryDim) {
            const havingSql = havingThreshold
                ? `\n                HAVING COUNT(DISTINCT f.CustomerKey) ${havingThreshold.op} ${havingThreshold.value}`
                : '';
            return `
                SELECT
                    t.SalesTerritoryRegion AS TerritoryName,
                    COUNT(DISTINCT f.CustomerKey) AS CustomerCount
                FROM FactInternetSales f
                JOIN DimSalesTerritory t
                    ON f.SalesTerritoryKey = t.SalesTerritoryKey
                GROUP BY t.SalesTerritoryRegion${havingSql}
                ORDER BY CustomerCount ${sortOrder};
            `;
        }

        // 2. Grouped customer counts by country
        if (isCustomerTopic && isCountryDim) {
            return `
                SELECT
                    t.SalesTerritoryCountry AS CountryName,
                    COUNT(DISTINCT f.CustomerKey) AS CustomerCount
                FROM FactInternetSales f
                JOIN DimSalesTerritory t
                    ON f.SalesTerritoryKey = t.SalesTerritoryKey
                GROUP BY t.SalesTerritoryCountry
                ORDER BY CustomerCount ${sortOrder};
            `;
        }

        // 3. Simple list of sales territories
        if (!hasGrouping && !isRevenueTopic && !isCustomerTopic && isListIntent && isTerritoryDim) {
            return `
                SELECT SalesTerritoryRegion, SalesTerritoryCountry
                FROM DimSalesTerritory;
            `;
        }

        // 3b. Grouped revenue/sales by territory or country
        if (isRevenueTopic && isTerritoryDim) {
            return `
                SELECT
                    t.SalesTerritoryRegion AS TerritoryName,
                    SUM(f.SalesAmount) AS TotalSales
                FROM FactInternetSales f
                JOIN DimSalesTerritory t
                    ON f.SalesTerritoryKey = t.SalesTerritoryKey
                GROUP BY t.SalesTerritoryRegion
                ORDER BY TotalSales ${sortOrder};
            `;
        }

        if (isRevenueTopic && isCountryDim) {
            return `
                SELECT
                    t.SalesTerritoryCountry AS CountryName,
                    SUM(f.SalesAmount) AS TotalSales
                FROM FactInternetSales f
                JOIN DimSalesTerritory t
                    ON f.SalesTerritoryKey = t.SalesTerritoryKey
                GROUP BY t.SalesTerritoryCountry
                ORDER BY TotalSales ${sortOrder};
            `;
        }

        // 4. Product color, subcategory, and category analysis
        if (isColorDim && isProductTopic) {
            const havingSql = havingThreshold
                ? `\n                HAVING COUNT(*) ${havingThreshold.op} ${havingThreshold.value}`
                : '';
            return `
                SELECT Color, COUNT(*) AS ProductCount
                FROM DimProduct
                WHERE Color IS NOT NULL
                GROUP BY Color${havingSql}
                ORDER BY ProductCount DESC;
            `;
        }

        if (isSubcategoryDim && isProductTopic) {
            return `
                SELECT
                    s.EnglishProductSubcategoryName AS SubcategoryName,
                    COUNT(p.ProductKey) AS ProductCount
                FROM DimProduct p
                JOIN DimProductSubcategory s ON p.ProductSubcategoryKey = s.ProductSubcategoryKey
                GROUP BY s.EnglishProductSubcategoryName
                ORDER BY ProductCount DESC;
            `;
        }

        if (isCategoryDim) {
            // Simple list of categories
            if (!hasGrouping && !isRevenueTopic && !isCountTopic && !isPriceTopic && isListIntent) {
                return `
                    SELECT ProductCategoryKey, EnglishProductCategoryName
                    FROM DimProductCategory;
                `;
            }

            // Product count by category (with LEFT JOIN when requested)
            if (isProductTopic && isCountTopic && !isRevenueTopic) {
                const joinType = isLeftJoinIntent ? 'LEFT JOIN' : 'JOIN';
                return `
                    SELECT
                        c.EnglishProductCategoryName AS CategoryName,
                        COUNT(p.ProductKey) AS ProductCount
                    FROM DimProduct p
                    ${joinType} DimProductSubcategory s ON p.ProductSubcategoryKey = s.ProductSubcategoryKey
                    ${joinType} DimProductCategory c ON s.ProductCategoryKey = c.ProductCategoryKey
                    GROUP BY c.EnglishProductCategoryName
                    ORDER BY ProductCount DESC;
                `;
            }

            // Average list price per category
            if (isPriceTopic && /\b(moyen|moyenne|average|avg)\b/.test(q)) {
                return `
                    SELECT
                        c.EnglishProductCategoryName AS CategoryName,
                        AVG(p.ListPrice) AS AvgListPrice
                    FROM DimProduct p
                    JOIN DimProductSubcategory s ON p.ProductSubcategoryKey = s.ProductSubcategoryKey
                    JOIN DimProductCategory c ON s.ProductCategoryKey = c.ProductCategoryKey
                    GROUP BY c.EnglishProductCategoryName
                    ORDER BY AvgListPrice DESC;
                `;
            }

            // Revenue by product category (with optional HAVING threshold)
            if (isRevenueTopic || hasGrouping) {
                const havingSql = havingThreshold
                    ? `\n                HAVING SUM(f.SalesAmount) ${havingThreshold.op} ${havingThreshold.value}`
                    : '';
                return `
                    SELECT
                        c.EnglishProductCategoryName AS CategoryName,
                        SUM(f.SalesAmount) AS TotalSales
                    FROM FactInternetSales f
                    JOIN DimProduct p
                        ON f.ProductKey = p.ProductKey
                    JOIN DimProductSubcategory s
                        ON p.ProductSubcategoryKey = s.ProductSubcategoryKey
                    JOIN DimProductCategory c
                        ON s.ProductCategoryKey = c.ProductCategoryKey
                    GROUP BY c.EnglishProductCategoryName${havingSql}
                    ORDER BY TotalSales ${sortOrder};
                `;
            }
        }

        // 5. Top N best-selling products (must never hijack explicit customer or reseller queries)
        if (
            !isCustomerTopic &&
            !isResellerTopic &&
            (
                (/\btop\s+-?\d+\b/.test(q) && isProductTopic) ||
                q.includes('5 produits') ||
                q.includes('top 5 produit') ||
                q.includes('plus de ventes') ||
                q.includes('produits les plus vendus') ||
                q.includes('best selling products') ||
                q.includes('best-selling products') ||
                q.includes('top selling products') ||
                q.includes('meilleurs produits')
            )
        ) {
            const topN = this._extractSafeTopN(q, 'produits?|products?', 5, 100);
            if (topN === null) return 'CANNOT_ANSWER';
            const asksRevenue = /(chiffre d affaires|chiffre affaires|revenue|revenu)/.test(q);

            if (asksRevenue) {
                return `
                    SELECT TOP ${topN}
                        p.EnglishProductName AS ProductName,
                        SUM(f.SalesAmount) AS TotalSales
                    FROM FactInternetSales f
                    JOIN DimProduct p
                        ON f.ProductKey = p.ProductKey
                    GROUP BY p.EnglishProductName
                    ORDER BY TotalSales DESC;
                `;
            }

            return `
                SELECT TOP ${topN}
                    p.EnglishProductName AS ProductName,
                    SUM(f.OrderQuantity) AS TotalQuantity
                FROM FactInternetSales f
                JOIN DimProduct p
                    ON f.ProductKey = p.ProductKey
                GROUP BY p.EnglishProductName
                ORDER BY TotalQuantity DESC;
            `;
        }

        // 6. Revenue / Sales per month
        if (isMonthDim) {
            return `
                SELECT
                    d.CalendarYear AS SalesYear,
                    d.MonthNumberOfYear AS MonthNumber,
                    d.EnglishMonthName AS MonthName,
                    SUM(f.SalesAmount) AS TotalSales
                FROM FactInternetSales f
                JOIN DimDate d
                    ON f.OrderDateKey = d.DateKey
                GROUP BY d.CalendarYear, d.MonthNumberOfYear, d.EnglishMonthName
                ORDER BY d.CalendarYear ASC, d.MonthNumberOfYear ASC;
            `;
        }

        // 7. Specific year filter (e.g., 2012 orders or 2013 revenue) before generic yearly grouping
        if (specificYear && !hasGrouping) {
            if (isOrderTopic && isCountTopic) {
                return `
                    SELECT COUNT(DISTINCT f.SalesOrderNumber) AS OrderCount
                    FROM FactInternetSales f
                    JOIN DimDate d ON f.OrderDateKey = d.DateKey
                    WHERE d.CalendarYear = ${specificYear};
                `;
            }
            if (isRevenueTopic) {
                return `
                    SELECT SUM(f.SalesAmount) AS TotalSales
                    FROM FactInternetSales f
                    JOIN DimDate d ON f.OrderDateKey = d.DateKey
                    WHERE d.CalendarYear = ${specificYear};
                `;
            }
        }

        // 7b. Revenue / Sales per year
        if (isYearDim || q.includes('evolution des ventes')) {
            return `
                SELECT
                    d.CalendarYear AS SalesYear,
                    SUM(f.SalesAmount) AS TotalSales
                FROM FactInternetSales f
                JOIN DimDate d
                    ON f.OrderDateKey = d.DateKey
                GROUP BY d.CalendarYear
                ORDER BY SalesYear ASC;
            `;
        }

        // 7c. Simple customer listing (e.g., "Affiche les 5 premiers clients.", "Show the first 5 customers.")
        const hasOrderMetric = /\b(achats|achat|commandes|commande|purchases|purchase|orders|order)\b/.test(q);
        const isFirstCustomersList =
            isCustomerTopic &&
            !isRevenueTopic &&
            !hasOrderMetric &&
            !hasGrouping &&
            !isTerritoryDim &&
            !isCountryDim &&
            !isTerritoryGroup &&
            !isCityDim &&
            !isGenderDim &&
            !isHouseOwnerDim &&
            !isCountTopic &&
            !/\b(top|best|meilleur|meilleurs|plus de ventes|highest)\b/.test(q) &&
            (
                /\b(?:-?\d+\s+)?(?:premiers?|first)\s+(?:-?\d+\s+)?(?:clients?|customers?)\b/.test(q) ||
                (isListIntent && /\b(?:clients?|customers?)\b/.test(q))
            );

        if (isFirstCustomersList) {
            const firstMatch = q.match(/\b(?:premiers?|first)\s+(-?\d+)\b/) || q.match(/\b(-?\d+)\s+(?:premiers?|first)\b/);
            let listN = 5;
            if (firstMatch) {
                const parsed = parseInt(firstMatch[1], 10);
                if (!Number.isInteger(parsed) || parsed <= 0) return 'CANNOT_ANSWER';
                listN = Math.min(parsed, 100);
            } else {
                listN = this._extractSafeTopN(q, 'premiers?\\s+clients?|first\\s+customers?|clients?|customers?', 5, 100);
                if (listN === null) return 'CANNOT_ANSWER';
            }
            return `
                SELECT TOP ${listN}
                    CustomerKey,
                    FirstName,
                    LastName
                FROM DimCustomer
                ORDER BY CustomerKey ASC;
            `;
        }

        // 7d. Top-N customer ranking (by total sales OR by order count; ambiguous requests return CANNOT_ANSWER)
        const hasExplicitTopNumber =
            /\btop\s+-?\d+\b/.test(q) ||
            /\b-?\d+\s+(?:meilleurs?\s+)?(?:clients?|customers?)\b/.test(q);
        const isTopCustomerQuery =
            isCustomerTopic &&
            !isTerritoryDim &&
            !isCountryDim &&
            !isTerritoryGroup &&
            !isCityDim &&
            !isGenderDim &&
            !isHouseOwnerDim &&
            !q.includes('nombre de clients') &&
            !q.includes('total des clients') &&
            !q.includes('combien de clients') &&
            (
                hasExplicitTopNumber ||
                /\b(top\s+customer|top\s+customers|best\s+customer|best\s+customers|meilleur\s+client|meilleurs\s+clients)\b/.test(q) ||
                /\b(most\s+orders|most\s+purchases|highest\s+sales|le\s+plus\s+de\s+ventes|plus\s+de\s+ventes|plus\s+d\s+achats|plus\s+de\s+commandes|client\s+qui\s+achete\s+le\s+plus|client\s+ayant\s+effectue\s+le\s+plus)\b/.test(q)
            );

        if (isTopCustomerQuery || (hasOrderMetric && /\b(plus d achats|le plus d achats|most purchases|most orders)\b/.test(q))) {
            const isSingularTop = !hasExplicitTopNumber && /\b(top\s+customer|best\s+customer|meilleur\s+client|quel est le client|le client)\b/.test(q);
            const topN = this._extractSafeTopN(q, 'clients?|customers?', isSingularTop ? 1 : 5, 100);
            if (topN === null) {
                return 'CANNOT_ANSWER';
            }

            // Task 1 / Task 3: Top-N customers by total sales / revenue
            if (isRevenueTopic && !hasOrderMetric) {
                return `
                    SELECT TOP ${topN}
                        c.CustomerKey,
                        c.FirstName,
                        c.LastName,
                        SUM(f.SalesAmount) AS TotalSales
                    FROM FactInternetSales f
                    JOIN DimCustomer c
                        ON f.CustomerKey = c.CustomerKey
                    GROUP BY c.CustomerKey, c.FirstName, c.LastName
                    ORDER BY TotalSales DESC;
                `;
            }

            // Task 2: Top-N customers by number of orders / purchases
            if (hasOrderMetric) {
                return `
                    SELECT TOP ${topN}
                        c.CustomerKey,
                        c.FirstName,
                        c.LastName,
                        COUNT(DISTINCT f.SalesOrderNumber) AS OrderCount
                    FROM FactInternetSales f
                    JOIN DimCustomer c
                        ON f.CustomerKey = c.CustomerKey
                    GROUP BY c.CustomerKey, c.FirstName, c.LastName
                    ORDER BY OrderCount DESC;
                `;
            }

            // Task 3 (Ambiguous): e.g. "Show me the top 5 customers.", "Who are the best customers?"
            return 'CANNOT_ANSWER';
        }

        // 8. Distinct ordering customers & distinct internet orders
        if (!hasGrouping && isCustomerTopic && isCountTopic && /\b(distinct|distincts|commande|commandes|au moins une)\b/.test(q)) {
            return `
                SELECT COUNT(DISTINCT CustomerKey) AS OrderingCustomers
                FROM FactInternetSales;
            `;
        }

        if (!hasGrouping && isOrderTopic && isCountTopic && !/\b(ligne|lignes|line|lines)\b/.test(q)) {
            return `
                SELECT COUNT(DISTINCT SalesOrderNumber) AS OrderCount
                FROM FactInternetSales;
            `;
        }

        // 8b. Global total number of customers (only when NOT grouped)
        if (
            !hasGrouping &&
            !isTerritoryDim &&
            !isCountryDim &&
            !isGenderDim &&
            !isHouseOwnerDim &&
            !isCityDim &&
            (
                q.includes('nombre total de clients') ||
                q.includes('nombre de clients') ||
                q.includes('combien de clients') ||
                q.includes('total des clients') ||
                q.includes('total clients') ||
                q.includes('clients enregistres') ||
                q.includes('total number of customers') ||
                q.includes('how many customers') ||
                q.includes('total customers') ||
                q.includes('registered customers')
            )
        ) {
            return `
                SELECT COUNT(*) AS TotalCustomers
                FROM DimCustomer;
            `;
        }

        // 9. Global specialized aggregates (quantity, average, freight+tax, sales+cost, product list prices)
        if (!hasGrouping && isQuantityTopic && !isProductTopic) {
            return `
                SELECT SUM(OrderQuantity) AS TotalQuantity
                FROM FactInternetSales;
            `;
        }

        if (!hasGrouping && isPriceTopic && isProductTopic && /\b(finis|finished)\b/.test(q)) {
            return `
                SELECT
                    AVG(ListPrice) AS AvgListPrice,
                    MIN(ListPrice) AS MinListPrice,
                    MAX(ListPrice) AS MaxListPrice
                FROM DimProduct
                WHERE FinishedGoodsFlag = 1;
            `;
        }

        if (!hasGrouping && /\b(moyen|moyenne|average|avg)\b/.test(q) && isRevenueTopic) {
            return `
                SELECT AVG(SalesAmount) AS AvgSalesAmount
                FROM FactInternetSales;
            `;
        }

        if (!hasGrouping && /\b(frais de livraison|freight)\b/.test(q) && /\b(tax|taxes|taxe)\b/.test(q)) {
            return `
                SELECT SUM(Freight) AS TotalFreight, SUM(TaxAmt) AS TotalTax
                FROM FactInternetSales;
            `;
        }

        if (!hasGrouping && isRevenueTopic && /\b(cout|cost|couts|costs)\b/.test(q)) {
            return `
                SELECT SUM(SalesAmount) AS TotalSales, SUM(TotalProductCost) AS TotalCost
                FROM FactInternetSales;
            `;
        }

        // 9b. Global total sales revenue (only when NOT grouped)
        if (
            !hasGrouping &&
            !isCategoryDim &&
            !isMonthDim &&
            !isYearDim &&
            !isTerritoryDim &&
            !isCountryDim &&
            (
                q.includes('chiffre d affaires total') ||
                q.includes('chiffre affaires total') ||
                q.includes('ca total') ||
                q.includes('ventes totales') ||
                q.includes('revenu total') ||
                q.includes('total des ventes') ||
                q.includes('total du chiffre d affaires') ||
                q.includes('total sales revenue') ||
                q.includes('total revenue') ||
                q.includes('total sales') ||
                q.includes('chiffre d affaires')
            )
        ) {
            return `
                SELECT SUM(SalesAmount) AS TotalSales
                FROM FactInternetSales;
            `;
        }

        // 10. Global total number of products (only when NOT grouped)
        if (
            !hasGrouping &&
            !isCategoryDim &&
            !isSubcategoryDim &&
            !isColorDim &&
            (
                q.includes('nombre de produits') ||
                q.includes('combien de produits') ||
                q.includes('total des produits') ||
                q.includes('total number of products') ||
                q.includes('how many products') ||
                q.includes('total products')
            )
        ) {
            return `
                SELECT COUNT(*) AS TotalProducts
                FROM DimProduct;
            `;
        }

        return 'CANNOT_ANSWER';
    }

    /**
     * Safely parses a bounded positive integer TOP N (1..maxN, default maxN=100).
     * Returns null when an explicit TOP N is invalid (<= 0).
     */
    _extractSafeTopN(normalizedQuery, entityPattern, defaultN = 5, maxN = 100) {
        const topRegex = new RegExp(`\\btop\\s+(-?\\d+)\\b`);
        const entityRegex = new RegExp(`\\b(-?\\d+)\\s+(?:meilleurs?\\s+|best\\s+|top\\s+)?(?:${entityPattern})\\b`);
        const match = normalizedQuery.match(topRegex) || normalizedQuery.match(entityRegex);
        if (!match) {
            return defaultN;
        }
        const parsed = parseInt(match[1], 10);
        if (!Number.isInteger(parsed) || parsed <= 0) {
            return null;
        }
        return Math.min(parsed, maxN);
    }

    /**
     * Returns a user-facing clarification prompt when a question is structurally ambiguous
     * (e.g., "Show me the top 5 customers." or "Who are the best customers?") rather than inventing a metric.
     *
     * @param {string} userQuestion
     * @returns {string|null}
     */
    getClarificationMessage(userQuestion) {
        if (!userQuestion || typeof userQuestion !== 'string') {
            return null;
        }

        const q = userQuestion
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[’']/g, ' ')
            .replace(/[?!.,;:]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();

        const isFrench = /\b(quels?|quelles?|montre|affiche|donne|meilleurs?|clients?|categorie|chiffre|commandes?|par)\b/.test(q) &&
            !/\b(show|who|what|which|give|top|best|customers?|orders?|sales|revenue|breakdown)\b/.test(q);

        const isCustomerEntity = /\b(client|clients|customer|customers)\b/.test(q);
        const isCustomerRankingIntent =
            isCustomerEntity &&
            /\b(top|best|meilleur|meilleurs)\b/.test(q);

        const hasSalesMetric = /(chiffre d affaires|chiffre affaires|\bca\b|revenu|revenue|ventes|sales)/.test(q);
        const hasOrderMetric = /\b(achats|achat|commandes|commande|purchases|purchase|orders|order)\b/.test(q);

        if (isCustomerRankingIntent && !hasSalesMetric && !hasOrderMetric) {
            if (isFrench) {
                return "Votre demande est ambiguë. Souhaitez-vous classer ces clients par chiffre d'affaires total, par nombre de commandes, ou selon un autre indicateur ?";
            }
            return 'Your request is ambiguous. Would you like to rank the customers by total sales, by number of orders, or by another metric?';
        }

        if (/\b(repartition|breakdown)\b/.test(q) && /\b(categorie|category)\b/.test(q) && !hasSalesMetric && !hasOrderMetric) {
            if (isFrench) {
                return "Votre demande est ambiguë. Souhaitez-vous analyser les catégories par chiffre d'affaires total, par quantité vendue ou par nombre de produits ?";
            }
            return 'Your request is ambiguous. Would you like to analyze categories by total sales, by quantity sold, or by number of products?';
        }

        return null;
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