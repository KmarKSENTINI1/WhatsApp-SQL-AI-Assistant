const schemaService = require('./schema.service');
const promptService = require('./prompt.service');
const llmService = require('./llm.service');
const sqlValidator = require('../utils/sql-validator');
const sqlIntentDetector = require('../utils/sql-intent-detector');
const sqlService = require('./sql.service');
const { sanitizeLogMessage } = require('../utils/log-sanitizer');

/**
 * Orchestration service for natural language Text-to-SQL processing.
 */
class TextToSQLService {
    /**
     * Converts a user question into SQL, validates it via SQLValidator, and executes it via SQLService.
     * 
     * @param {string} userQuestion - The natural language question.
     * @param {Object} [options={}] - Optional processing context.
     * @param {Object|null} [options.sessionContext=null] - Isolated conversation context for the current user.
     * @returns {Promise<{success: boolean, sql: string|null, question: string, data?: Array<Object>, refusalCategory?: string|null, refusalMessage?: string|null, error?: string}>}
     */
    async processQuestion(userQuestion, options = {}) {
        const qLen = typeof userQuestion === 'string' ? userQuestion.length : 0;
        const sessionContext = options && typeof options === 'object' ? (options.sessionContext || null) : null;
        console.log(`[Text-to-SQL] Processing question (length=${qLen}, hasContext=${Boolean(sessionContext?.history?.length)})`);

        if (!userQuestion || typeof userQuestion !== 'string' || userQuestion.trim().length === 0) {
            return {
                success: false,
                sql: null,
                question: userQuestion || '',
                error: 'User question must be a non-empty string.'
            };
        }

        // 0. Pre-LLM forbidden operation intent check
        const intent = sqlIntentDetector.detectForbiddenIntent(userQuestion);
        if (intent.forbidden) {
            console.warn(`🛡️ [Security] Forbidden intent detected (${intent.category}) before LLM generation.`);
            return {
                success: false,
                sql: null,
                question: userQuestion,
                refusalCategory: intent.category,
                refusalMessage: intent.message,
                error: `Forbidden SQL operation (${intent.category})`
            };
        }

        try {
            // 1. Fetch current approved schema metadata
            const schema = await schemaService.getSchema();

            // 2. Build structured system prompt with optional isolated session context
            const systemPrompt = promptService.buildSystemPrompt(schema, sessionContext);

            // 3. Generate SQL query via LLM (never reusing stored SQL directly)
            console.log('[Text-to-SQL] Generating SQL...');
            const rawSql = await llmService.generateSQL(systemPrompt, userQuestion, sessionContext);

            if (!rawSql || rawSql.trim() === 'CANNOT_ANSWER') {
                const clarificationMessage = typeof llmService.getClarificationMessage === 'function'
                    ? llmService.getClarificationMessage(userQuestion)
                    : null;

                if (clarificationMessage) {
                    console.warn('[Text-to-SQL] Ambiguous question detected; requesting clarification.');
                    return {
                        success: false,
                        sql: null,
                        question: userQuestion,
                        clarificationMessage,
                        error: 'Clarification needed: ambiguous analytical metric.'
                    };
                }

                console.warn('[Text-to-SQL] Question cannot be answered using available database schema.');
                return {
                    success: false,
                    sql: null,
                    question: userQuestion,
                    error: 'The question cannot be answered using the available database schema.'
                };
            }

            // 4. Mandatorily validate generated SQL BEFORE executing
            try {
                sqlValidator.validate(rawSql);
            } catch (validationError) {
                // MANDATORY SECURITY RULE: DO NOT execute if validation fails!
                return {
                    success: false,
                    sql: rawSql,
                    question: userQuestion,
                    refusalCategory: validationError.category || null,
                    refusalMessage: validationError.refusalMessage || null,
                    error: `SQL Security Validation Failed: ${validationError.message}`
                };
            }

            // 5. Execute validated read-only SQL query on SQL Server
            const data = await sqlService.executeQuery(rawSql);
            const rowCount = Array.isArray(data) ? data.length : 0;
            console.log(`[SQL Service] Number of returned rows: ${rowCount}`);

            return {
                success: true,
                sql: rawSql,
                question: userQuestion,
                data: data
            };

        } catch (error) {
            console.error('❌ Text-to-SQL Pipeline Error:', sanitizeLogMessage(error.message));
            return {
                success: false,
                sql: null,
                question: userQuestion,
                error: error.message
            };
        }
    }
}

module.exports = new TextToSQLService();
