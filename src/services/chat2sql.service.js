const textToSQLService = require('./text-to-sql.service');
const resultFormatterService = require('./result-formatter.service');
const whatsappService = require('./whatsapp.service');
const chartService = require('./chart.service');
const sessionService = require('./session.service');
const sqlIntentDetector = require('../utils/sql-intent-detector');
const { sanitizeLogMessage } = require('../utils/log-sanitizer');

/**
 * Orchestration service for handling Chat2SQL end-to-end WhatsApp messaging flow.
 */
class Chat2SQLService {
    constructor() {
        // In-memory set to prevent duplicate processing of re-delivered WhatsApp webhook messages
        this.processedMessages = new Set();
        this.MAX_PROCESSED_MESSAGES_CACHE = 1000;
    }

    /**
     * Entry point for processing an incoming WhatsApp message object.
     * 
     * @param {Object} messageObj - WhatsApp message payload object from webhook.
     * @param {string} [contactName='User'] - Sender contact profile name.
     */
    async handleIncomingMessage(messageObj, contactName = 'User') {
        const senderNumber = messageObj.from;
        const messageId = messageObj.id;

        // 1. Prevent duplicate event processing
        if (messageId && this.processedMessages.has(messageId)) {
            console.log(`ℹ️ [WhatsApp] Duplicate message ignored (ID: ${messageId})`);
            return;
        }

        if (messageId) {
            this._trackProcessedMessage(messageId);
        }

        // 2. Handle non-text message types
        if (messageObj.type !== 'text') {
            console.log(`ℹ️ [WhatsApp] Non-text message received (${messageObj.type}) from ${this._maskPhoneNumber(senderNumber)}`);
            await whatsappService.sendTextMessage(
                senderNumber,
                "Pour le moment, envoyez-moi une question sous forme de texte."
            );
            return;
        }

        const userQuestion = messageObj.text.body;

        console.log(`[WhatsApp] Incoming message (id=${messageId || 'n/a'}, from=${this._maskPhoneNumber(senderNumber)}, length=${userQuestion.length})`);
        console.log(`[Chat2SQL] Processing question...`);

        try {
            // 2b. Pre-LLM forbidden database intent check
            const intent = sqlIntentDetector.detectForbiddenIntent(userQuestion);
            if (intent.forbidden) {
                console.warn(`🛡️ [Security] Forbidden intent blocked before LLM (${intent.category})`);
                const refusalDelivery = await whatsappService.sendTextMessage(senderNumber, intent.message);
                this._logTextDeliveryResult(senderNumber, refusalDelivery);
                return;
            }

            // 2c. Retrieve isolated session context for this WhatsApp sender ID
            let sessionContext = null;
            try {
                sessionContext = sessionService.getConversationContext(senderNumber);
            } catch (sessionErr) {
                console.warn(`⚠️ [Session] Could not retrieve session safely: ${sessionErr.message}`);
                sessionContext = { history: [], lastQuestion: null, lastQuery: null, lastRowCount: 0 };
            }

            // 3. Process question through Text-to-SQL pipeline (TextToSQL -> Validator -> SQLService)
            const textToSqlResult = await textToSQLService.processQuestion(userQuestion, { sessionContext });

            if (!textToSqlResult.success) {
                console.warn(`⚠️ [Chat2SQL] Pipeline reported failure for messageId=${messageId || 'n/a'}`);

                let userErrorMessage = "❌ Désolé, je n'ai pas pu traiter votre demande.";

                if (textToSqlResult.refusalMessage) {
                    userErrorMessage = textToSqlResult.refusalMessage;
                } else if (textToSqlResult.clarificationMessage) {
                    userErrorMessage = textToSqlResult.clarificationMessage;
                } else if (textToSqlResult.error && textToSqlResult.error.includes('cannot be answered')) {
                    userErrorMessage = "Je ne peux pas répondre à cette question avec les données disponibles.";
                }

                const errDelivery = await whatsappService.sendTextMessage(senderNumber, userErrorMessage);
                this._logTextDeliveryResult(senderNumber, errDelivery);
                return;
            }

            // 4. Format SQL result recordset into WhatsApp text
            const formattedText = resultFormatterService.formatResult(textToSqlResult.data, {
                question: userQuestion,
                sql: textToSqlResult.sql
            });

            console.log(`[Formatter] Formatted result (${formattedText.length} chars)`);

            // 4b. Persist validated turn to isolated user session
            try {
                sessionService.addMessage(senderNumber, 'user', userQuestion);
                sessionService.setLastSQLInfo(senderNumber, textToSqlResult.sql, textToSqlResult.data);
                sessionService.addMessage(senderNumber, 'model', formattedText);
            } catch (sessionUpdateErr) {
                console.warn(`⚠️ [Session] Could not update session: ${sessionUpdateErr.message}`);
            }

            // 5. Send the text response first
            const textDeliveryResult = await whatsappService.sendTextMessage(senderNumber, formattedText);
            this._logTextDeliveryResult(senderNumber, textDeliveryResult);

            // 6. Generate and send a chart when the results are suitable
            const chartData = this._getChartData(
                userQuestion,
                textToSqlResult.data
            );

            if (chartData) {
                let chartPath = null;
                try {
                    chartPath = await chartService.generateChartPNG(
                        chartData,
                        `chart-${Date.now()}.png`
                    );
                    console.log(`[Chart] Chart generation result: success (${chartPath})`);

                    const imageDeliveryResult = await whatsappService.sendImageMessage(
                        senderNumber,
                        chartPath,
                        `Graphique : ${chartData.title}`
                    );

                    console.log(
                        `[WhatsApp] Image delivery result: sent to ${this._maskPhoneNumber(senderNumber)} (messageId=${imageDeliveryResult?.messages?.[0]?.id || 'n/a'})`
                    );
                } catch (chartError) {
                    if (!chartPath) {
                        console.error(`[Chart] Chart generation result: failed (${chartError.message})`);
                    } else {
                        console.error(`[WhatsApp] Image delivery result: failed (${chartError.message})`);
                    }
                }
            }

        } catch (error) {
            console.error('❌ [Chat2SQL] Unexpected error in orchestration flow:', sanitizeLogMessage(error.message));

            // Send user-friendly controlled fallback message (never expose internal secrets or stack traces)
            const userFallbackMessage = "❌ Désolé, je n'ai pas pu traiter votre demande.";
            try {
                const errDelivery = await whatsappService.sendTextMessage(senderNumber, userFallbackMessage);
                this._logTextDeliveryResult(senderNumber, errDelivery);
            } catch (sendErr) {
                console.error(`❌ [WhatsApp] Text delivery result: failed (${sendErr.message})`);
            }
        }
    }

    _maskPhoneNumber(phone) {
        if (!phone || typeof phone !== 'string') return '***';
        const trimmed = phone.trim();
        if (trimmed.length <= 4) return '***';
        return `***${trimmed.slice(-4)}`;
    }

    /**
     * Logs WhatsApp text delivery status accurately without masking errors as success.
     */
    _logTextDeliveryResult(senderNumber, deliveryResult) {
        const masked = this._maskPhoneNumber(senderNumber);
        if (deliveryResult && (deliveryResult.success === false || deliveryResult.error)) {
            if (deliveryResult.simulated) {
                console.warn(`⚠️ [WhatsApp] Text delivery result: simulated (to=${masked}, reason=${deliveryResult.message || 'missing configuration'})`);
            } else {
                console.error(`❌ [WhatsApp] Text delivery result: failed (to=${masked}, error=${deliveryResult.error || deliveryResult.message || 'unknown error'})`);
            }
            return;
        }

        const msgId = deliveryResult?.messages?.[0]?.id || 'n/a';
        console.log(`[WhatsApp] Text delivery result: sent to ${masked} (messageId=${msgId})`);
    }

    /**
     * Dynamically detects whether SQL results contain a categorical/time dimension
     * and a numeric measure suitable for charting.
     */
    _getChartData(question, rows) {
        if (!Array.isArray(rows) || rows.length < 2) {
            console.log(`[Chart] Chart eligibility: ineligible (${Array.isArray(rows) ? rows.length : 0} row(s))`);
            return null;
        }

        const normalizedQuestion = (question || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[’']/g, ' ');

        const keys = Object.keys(rows[0] || {});
        if (keys.length < 2) {
            console.log('[Chart] Chart eligibility: ineligible (fewer than 2 columns)', keys);
            return null;
        }

        const hasKeyword = (...keywords) =>
            keywords.some(keyword => normalizedQuestion.includes(keyword));

        const normalizeKey = key =>
            key.toLowerCase()
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-z0-9]/g, '');

        const isIdOrKeyColumn = key =>
            /^(id|key)$/i.test(key) || /key$/i.test(key) || /id$/i.test(key);

        const isTimeColumn = key =>
            /^(calendaryear|salesyear|fiscalyear|year|annee|monthname|monthnumber|monthnumberofyear|salesmonth|month|mois)$/.test(normalizeKey(key));

        const isNumericColumn = key =>
            rows.every(row =>
                row[key] !== null &&
                row[key] !== undefined &&
                row[key] !== '' &&
                typeof row[key] !== 'boolean' &&
                Number.isFinite(Number(row[key]))
            );

        const isValidLabelColumn = key =>
            rows.every(row => {
                const v = row[key];
                return v !== null && v !== undefined && String(v).trim() !== '' && String(v) !== 'null' && String(v) !== 'undefined';
            });

        const numericKeys = keys.filter(isNumericColumn);
        const categoricalKeys = keys.filter(key => !numericKeys.includes(key) && isValidLabelColumn(key));

        // 1. Dynamically detect the dimension (X-axis)
        const nonIdCategoricalKeys = categoricalKeys.filter(k => !isIdOrKeyColumn(k));
        const candidateCategorical = nonIdCategoricalKeys.length > 0 ? nonIdCategoricalKeys : categoricalKeys;
        const timeKeys = keys.filter(key => isTimeColumn(key) && isValidLabelColumn(key));

        let labelKey = null;
        const hasFirstNameCol = candidateCategorical.some(k => normalizeKey(k) === 'firstname');
        const hasLastNameCol = candidateCategorical.some(k => normalizeKey(k) === 'lastname');
        const useCombinedCustomerName = hasKeyword('client', 'customer') && hasFirstNameCol && hasLastNameCol;

        if (useCombinedCustomerName) {
            labelKey = 'CustomerName';
        } else if (candidateCategorical.length === 1) {
            labelKey = candidateCategorical[0];
        } else if (candidateCategorical.length > 1) {
            const dimensionHints = [
                { q: ['territoire', 'territory', 'region'], col: /territory|territoire|region/ },
                { q: ['pays', 'country'], col: /country|pays/ },
                { q: ['categorie', 'category'], col: /category|categorie/ },
                { q: ['produit', 'product'], col: /product|produit/ },
                { q: ['mois', 'month'], col: /month|mois/ },
                { q: ['client', 'customer'], col: /customer|client|name/ }
            ];
            for (const hint of dimensionHints) {
                if (hasKeyword(...hint.q)) {
                    const matched = candidateCategorical.find(k => hint.col.test(normalizeKey(k)));
                    if (matched) {
                        labelKey = matched;
                        break;
                    }
                }
            }
            if (!labelKey) {
                labelKey = candidateCategorical[0];
            }
        } else if (timeKeys.length >= 1) {
            labelKey = timeKeys[0];
        } else {
            console.log('[Chart] Chart eligibility: ineligible (no dimension column found)', keys);
            return null;
        }

        // 2. Dynamically detect the numeric measure (Y-axis) — never plot ID/Key or time columns as measures
        const measureCandidates = numericKeys.filter(
            key => key !== labelKey && !isIdOrKeyColumn(key) && !isTimeColumn(key)
        );

        if (measureCandidates.length === 0) {
            console.log('[Chart] Chart eligibility: ineligible (no numeric measure found)', keys);
            return null;
        }

        const isProductQuestion = hasKeyword('produit', 'product');
        const isCustomerQuestion = hasKeyword('client', 'customer');
        const isOrderQuestion = hasKeyword('commande', 'commandes', 'order', 'orders', 'achat', 'achats', 'purchase', 'purchases');
        const isQuantityQuestion = hasKeyword(
            'quantite', 'quantity', 'plus vendus',
            'les plus vendus', 'best selling', 'best-selling',
            'top 5 produit', '5 produits'
        );
        const isRevenueQuestion = hasKeyword(
            'chiffre d affaires', 'chiffre affaires',
            'revenu', 'revenue', 'ventes', 'sales'
        );
        const isProfitQuestion = hasKeyword('benefice', 'profit', 'marge', 'margin');

        let valueKey = null;

        if (measureCandidates.length === 1) {
            valueKey = measureCandidates[0];
        } else {
            const measurePatterns = [];
            if (isOrderQuestion) {
                measurePatterns.push(/ordercount|nombreachats|orders|commandes/);
            }
            if (isQuantityQuestion) {
                measurePatterns.push(/totalquantity|quantitysold|orderquantity|quantity|quantite|qty/);
            }
            if (isProfitQuestion) {
                measurePatterns.push(/profit|benefice|margin|marge/);
            }
            if (isCustomerQuestion) {
                measurePatterns.push(/customercount|totalcustomers|nombreclients|clientcount|count/);
            }
            if (isRevenueQuestion) {
                measurePatterns.push(/totalsales|salesamount|totalrevenue|revenue|amount|chiffreaffaires|totalca|ventes/);
            }

            const matchingKeys = measureCandidates.filter(key =>
                measurePatterns.some(pattern => pattern.test(normalizeKey(key)))
            );

            if (matchingKeys.length >= 1) {
                valueKey = matchingKeys[0];
            } else {
                valueKey = measureCandidates[0];
            }
        }

        // 3. Prepare labels & numeric series
        const labels = useCombinedCustomerName
            ? rows.map(row => {
                const fKey = candidateCategorical.find(k => normalizeKey(k) === 'firstname');
                const lKey = candidateCategorical.find(k => normalizeKey(k) === 'lastname');
                return `${String(row[fKey] || '').trim()} ${String(row[lKey] || '').trim()}`.trim();
            })
            : rows.map(row => String(row[labelKey]).trim());
        const data = rows.map(row => Number(row[valueKey]));

        if (
            !data.every(Number.isFinite) ||
            labels.some(label => !label || label === 'null' || label === 'undefined')
        ) {
            console.log('[Chart] Chart eligibility: ineligible (invalid labels or values)');
            return null;
        }

        // 4. Determine human-readable axis labels and chart type
        const normLabelKey = normalizeKey(labelKey);
        let xAxisLabel = labelKey;
        if (/territory|territoire|region/.test(normLabelKey) || hasKeyword('territoire', 'territory', 'region')) {
            xAxisLabel = 'Territoire';
        } else if (/country|pays/.test(normLabelKey) || hasKeyword('pays', 'country')) {
            xAxisLabel = 'Pays';
        } else if (/product|produit/.test(normLabelKey)) {
            xAxisLabel = 'Produit';
        } else if (/category|categorie/.test(normLabelKey)) {
            xAxisLabel = 'Catégorie';
        } else if (/year|annee/.test(normLabelKey)) {
            xAxisLabel = 'Année';
        } else if (/month|mois/.test(normLabelKey)) {
            xAxisLabel = 'Mois';
        } else if (/customer|client/.test(normLabelKey)) {
            xAxisLabel = 'Client';
        }

        const normValueKey = normalizeKey(valueKey);
        let datasetLabel = valueKey;
        let yAxisLabel = valueKey;
        if (/quantity|quantite|qty/.test(normValueKey) || (isQuantityQuestion && !isRevenueQuestion)) {
            datasetLabel = 'Quantité vendue';
            yAxisLabel = 'Quantité vendue';
        } else if (/ordercount|nombreachats|orders|commandes/.test(normValueKey)) {
            datasetLabel = 'Nombre de commandes';
            yAxisLabel = 'Nombre de commandes';
        } else if (/customer|client|count/.test(normValueKey) || (isCustomerQuestion && !isRevenueQuestion && !isProfitQuestion)) {
            datasetLabel = 'Nombre de clients';
            yAxisLabel = 'Nombre de clients';
        } else if (/profit|benefice|margin|marge/.test(normValueKey) || isProfitQuestion) {
            datasetLabel = 'Bénéfice';
            yAxisLabel = 'Bénéfice';
        } else if (/sales|revenue|amount|chiffre|ca/.test(normValueKey) || isRevenueQuestion) {
            datasetLabel = 'Chiffre d’affaires';
            yAxisLabel = 'Chiffre d’affaires';
        }

        const type = (
            isTimeColumn(labelKey) ||
            hasKeyword('evolution', 'par annee', 'par an', 'per year', 'by year', 'par mois', 'per month', 'by month', 'au fil du temps', 'over time')
        ) ? 'line' : 'bar';

        console.log(`[Chart] Chart eligibility: eligible (rows=${rows.length}, type=${type})`);
        console.log(`[Chart] Detected dimension: ${labelKey}`);
        console.log(`[Chart] Detected measure: ${valueKey}`);

        return {
            title: isProductQuestion && isQuantityQuestion && /top\s*5|\b5\b/.test(normalizedQuestion)
                ? 'Top 5 des produits les plus vendus'
                : question,
            type,
            labels,
            data,
            datasetLabel,
            xAxisLabel,
            yAxisLabel
        };
    }




    /**
     * Cache message ID to prevent duplicate processing.
     */
    _trackProcessedMessage(messageId) {
        if (this.processedMessages.size >= this.MAX_PROCESSED_MESSAGES_CACHE) {
            // Clear oldest entry
            const firstItem = this.processedMessages.values().next().value;
            this.processedMessages.delete(firstItem);
        }
        this.processedMessages.add(messageId);
    }
}

module.exports = new Chat2SQLService();
