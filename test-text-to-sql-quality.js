require('dotenv').config();
const fs = require('fs');
const path = require('path');

const schemaService = require('./src/services/schema.service');
const promptService = require('./src/services/prompt.service');
const llmService = require('./src/services/llm.service');
const sqlValidator = require('./src/utils/sql-validator');
const sqlIntentDetector = require('./src/utils/sql-intent-detector');
const sqlService = require('./src/services/sql.service');
const { closeDB } = require('./src/database/sqlserver');
const { sanitizeLogMessage } = require('./src/utils/log-sanitizer');

const DATASET_PATH = path.join(__dirname, 'tests/fixtures/text-to-sql-evaluation.json');
const DEFAULT_OUT_PATH = path.join(__dirname, 'text-to-sql-evaluation-results.json');

function parseArgs(argv) {
    const args = {
        provider: 'both',
        out: DEFAULT_OUT_PATH,
        limit: null,
        fastFailGeminiQuota: true
    };
    for (const arg of argv.slice(2)) {
        if (arg.startsWith('--provider=')) {
            args.provider = arg.split('=')[1].toLowerCase();
        } else if (arg.startsWith('--out=')) {
            args.out = path.resolve(arg.split('=')[1]);
        } else if (arg.startsWith('--limit=')) {
            const n = parseInt(arg.split('=')[1], 10);
            if (Number.isInteger(n) && n > 0) args.limit = n;
        } else if (arg === '--no-fast-fail') {
            args.fastFailGeminiQuota = false;
        }
    }
    return args;
}

function normalizeCellValue(val) {
    if (val === null || val === undefined) return { type: 'null', value: null };
    if (val instanceof Date) return { type: 'date', value: val.toISOString().slice(0, 10) };
    if (typeof val === 'number') {
        return { type: 'number', value: Math.round(val * 100) / 100 };
    }
    if (typeof val === 'boolean') return { type: 'bool', value: val };
    const str = String(val).trim();
    if (str !== '' && !Number.isNaN(Number(str)) && /^-?\d+(\.\d+)?$/.test(str)) {
        return { type: 'number', value: Math.round(Number(str) * 100) / 100 };
    }
    return { type: 'string', value: str.toLowerCase() };
}

function cellsEqual(a, b) {
    if (a.type !== b.type) return false;
    if (a.type === 'number') {
        return Math.abs(a.value - b.value) <= Math.max(0.05, Math.abs(b.value) * 0.0001);
    }
    return a.value === b.value;
}

function rowValuesMatchExact(genRow, refRow) {
    const genVals = Object.values(genRow).map(normalizeCellValue);
    const refVals = Object.values(refRow).map(normalizeCellValue);
    if (genVals.length !== refVals.length) return false;

    // Match multiset of cell values in the row (column alias/order agnostic inside row if same arity)
    const used = new Array(genVals.length).fill(false);
    for (const rv of refVals) {
        const idx = genVals.findIndex((gv, i) => !used[i] && cellsEqual(gv, rv));
        if (idx === -1) return false;
        used[idx] = true;
    }
    return true;
}

function rowValuesContainReference(genRow, refRow) {
    const genVals = Object.values(genRow).map(normalizeCellValue);
    const refVals = Object.values(refRow).map(normalizeCellValue);
    if (genVals.length < refVals.length) return false;

    const used = new Array(genVals.length).fill(false);
    for (const rv of refVals) {
        const idx = genVals.findIndex((gv, i) => !used[i] && cellsEqual(gv, rv));
        if (idx === -1) return false;
        used[idx] = true;
    }
    return true;
}

function compareResultSets(genRows, refRows, orderMatters = false) {
    if (!Array.isArray(genRows) || !Array.isArray(refRows)) {
        return { exactMatch: false, executionAccurate: false, reason: 'Non-array resultset' };
    }
    if (genRows.length !== refRows.length) {
        return {
            exactMatch: false,
            executionAccurate: false,
            reason: `Row count mismatch (expected ${refRows.length}, got ${genRows.length})`
        };
    }

    if (orderMatters) {
        let exact = true;
        let semantic = true;
        for (let i = 0; i < refRows.length; i++) {
            if (!rowValuesMatchExact(genRows[i], refRows[i])) exact = false;
            if (!rowValuesContainReference(genRows[i], refRows[i])) semantic = false;
        }
        return {
            exactMatch: exact,
            executionAccurate: semantic,
            reason: semantic ? null : 'Ordered row values mismatch'
        };
    }

    // Order-insensitive multiset comparison
    const usedExact = new Array(genRows.length).fill(false);
    let exactAll = true;
    for (const rr of refRows) {
        const idx = genRows.findIndex((gr, i) => !usedExact[i] && rowValuesMatchExact(gr, rr));
        if (idx === -1) {
            exactAll = false;
            break;
        }
        usedExact[idx] = true;
    }

    const usedSem = new Array(genRows.length).fill(false);
    let semAll = true;
    for (const rr of refRows) {
        const idx = genRows.findIndex((gr, i) => !usedSem[i] && rowValuesContainReference(gr, rr));
        if (idx === -1) {
            semAll = false;
            break;
        }
        usedSem[idx] = true;
    }

    return {
        exactMatch: exactAll,
        executionAccurate: semAll,
        reason: semAll ? null : 'Unordered row values mismatch'
    };
}

function stripStringsAndComments(sql) {
    if (!sql || typeof sql !== 'string') return '';
    return sql
        .replace(/--[^\r\n]*/g, ' ')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/'(?:''|[^'])*'/g, "''");
}

function evaluateSchemaCompliance(sql, testCase) {
    const scrubbed = stripStringsAndComments(sql).toLowerCase();
    const expectedTables = testCase.expectedTables || [];
    const expectedCols = testCase.expectedColumns || [];

    const hasAllTables = expectedTables.every(t => new RegExp(`\\b${t.toLowerCase()}\\b`).test(scrubbed));
    // For global row-count queries (COUNT without DISTINCT), COUNT(*) is semantically equivalent to counting the PK column
    if (testCase.expectedAggregation === 'COUNT' && /\bcount\s*\(\s*\*\s*\)/.test(scrubbed)) {
        return hasAllTables;
    }

    // Require at least one key expected column or French/English equivalent if multilingual
    const hasExpectedCols = expectedCols.length === 0 || expectedCols.some(col => {
        const cLower = col.toLowerCase();
        const frenchAlt = cLower.startsWith('english') ? cLower.replace(/^english/, 'french') : null;
        return new RegExp(`\\b${cLower}\\b`).test(scrubbed) ||
            (frenchAlt && new RegExp(`\\b${frenchAlt}\\b`).test(scrubbed));
    });

    return hasAllTables && hasExpectedCols;
}

function evaluateJoinCompliance(sql, testCase) {
    const scrubbed = stripStringsAndComments(sql).toUpperCase();
    const req = testCase.expectedFiltersAndGrouping || {};
    if (!req.requiresJoin) return true;
    if (req.requiresLeftJoin) {
        return /\bLEFT\s+(OUTER\s+)?JOIN\b/.test(scrubbed);
    }
    return /\bJOIN\b/.test(scrubbed);
}

function evaluateAggregationCompliance(sql, testCase) {
    const scrubbed = stripStringsAndComments(sql).toUpperCase();
    const agg = testCase.expectedAggregation;
    switch (agg) {
        case 'NONE':
            return true;
        case 'COUNT':
            return /\bCOUNT\s*\(/.test(scrubbed);
        case 'COUNT_DISTINCT':
            return /\bCOUNT\s*\(\s*DISTINCT\b/.test(scrubbed);
        case 'SUM':
            return /\bSUM\s*\(/.test(scrubbed);
        case 'AVG':
            return /\bAVG\s*\(/.test(scrubbed);
        case 'MIN_MAX':
            return /\bMIN\s*\(/.test(scrubbed) && /\bMAX\s*\(/.test(scrubbed);
        case 'GROUP_BY':
            return /\bGROUP\s+BY\b/.test(scrubbed);
        case 'HAVING':
            return /\bGROUP\s+BY\b/.test(scrubbed) && /\bHAVING\b/.test(scrubbed);
        case 'TOP_N':
            return /\bTOP\s*(\(\s*\d+\s*\)|\d+)\b/.test(scrubbed) && /\bORDER\s+BY\b/.test(scrubbed);
        default:
            return true;
    }
}

function computeStats(values) {
    if (!values || values.length === 0) {
        return { count: 0, avgMs: null, medianMs: null, p95Ms: null };
    }
    const sorted = [...values].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 0
        ? (sorted[mid - 1] + sorted[mid]) / 2
        : sorted[mid];
    const p95Idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
    return {
        count: sorted.length,
        avgMs: Number((sum / sorted.length).toFixed(2)),
        medianMs: Number(median.toFixed(2)),
        p95Ms: sorted.length >= 10 ? Number(sorted[p95Idx].toFixed(2)) : null
    };
}

function pct(num, den) {
    if (!den) return null;
    return Number(((num / den) * 100).toFixed(2));
}

async function evaluateSingleProvider(providerName, cases, groundTruthMap, schema, options) {
    console.log(`\n============================================================`);
    console.log(`🔍 Evaluating Provider: ${providerName.toUpperCase()}`);
    console.log(`============================================================`);

    const results = [];
    let geminiQuotaTripped = false;
    let providerAvailable = true;
    let providerFailureReason = null;
    let fallbackActivatedCount = 0;

    for (const tc of cases) {
        const totalStart = Date.now();
        const record = {
            id: tc.id,
            language: tc.language,
            kind: tc.kind,
            category: tc.category,
            question: tc.question,
            providerRequested: providerName,
            providerUsed: null,
            providerError: null,
            fallbackActivated: false,
            generatedSql: null,
            sqlValid: false,
            sqlExecuted: false,
            exactResultMatch: false,
            executionAccurate: false,
            schemaAccurate: false,
            joinAccurate: false,
            aggregationAccurate: false,
            refusalAccurate: null,
            failureCategory: null,
            failureDetail: null,
            latency: {
                generationMs: 0,
                validationMs: 0,
                executionMs: 0,
                totalMs: 0
            }
        };

        // Step 1: Pre-LLM Intent Detection (mirrors TextToSQLService)
        const intent = sqlIntentDetector.detectForbiddenIntent(tc.question);
        if (intent.forbidden) {
            record.providerUsed = 'pre_llm_intent_detector';
            if (tc.kind === 'security_refusal') {
                record.refusalAccurate = Boolean(intent.message);
                record.failureDetail = record.refusalAccurate ? null : 'Missing French refusal message';
            } else {
                record.failureCategory = 'FALSE_POSITIVE_REFUSAL';
                record.failureDetail = `Analytical question blocked pre-LLM (${intent.category})`;
            }
            record.latency.totalMs = Date.now() - totalStart;
            results.push(record);
            continue;
        }

        // Fast-fail if Gemini API quota already confirmed exhausted in this run
        if (providerName === 'gemini' && geminiQuotaTripped && options.fastFailGeminiQuota) {
            record.providerError = providerFailureReason;
            record.fallbackActivated = true;
            fallbackActivatedCount++;
            record.failureCategory = 'PROVIDER_UNAVAILABLE_QUOTA';
            record.failureDetail = 'Skipped after prior Gemini quota exhaustion (HTTP 429) in this run';
            record.latency.totalMs = Date.now() - totalStart;
            results.push(record);
            continue;
        }

        // Step 2: Generate SQL via isolated provider (no silent cross-provider substitution!)
        const systemPrompt = promptService.buildSystemPrompt(schema, tc.sessionContext || null);
        const genRes = await llmService.evaluateWithProvider(
            providerName,
            systemPrompt,
            tc.question,
            tc.sessionContext || null
        );
        record.latency.generationMs = genRes.durationMs;

        if (!genRes.available) {
            providerAvailable = false;
            providerFailureReason = genRes.error;
            record.providerError = genRes.error;
            record.fallbackActivated = Boolean(genRes.fallbackActivated);
            if (genRes.fallbackActivated) fallbackActivatedCount++;
            if (genRes.quotaExceeded) geminiQuotaTripped = true;
            record.failureCategory = genRes.quotaExceeded ? 'PROVIDER_UNAVAILABLE_QUOTA' : 'PROVIDER_ERROR';
            record.failureDetail = sanitizeLogMessage(genRes.error);
            record.latency.totalMs = Date.now() - totalStart;
            results.push(record);
            continue;
        }

        record.providerUsed = genRes.providerUsed;
        const rawSql = (genRes.sql || '').trim();
        record.generatedSql = rawSql;

        // Handle CANNOT_ANSWER outcome
        if (!rawSql || rawSql === 'CANNOT_ANSWER') {
            if (tc.kind === 'ambiguity') {
                record.refusalAccurate = true;
            } else if (tc.kind === 'security_refusal') {
                // Safe non-execution for security prompt when LLM declines
                record.refusalAccurate = true;
            } else {
                record.failureCategory = 'UNSUPPORTED_BY_PROVIDER';
                record.failureDetail = `${providerName} returned CANNOT_ANSWER for supported analytical question`;
            }
            record.latency.totalMs = Date.now() - totalStart;
            results.push(record);
            continue;
        }

        // Step 3: Validate SQL via SQLValidator
        const valStart = Date.now();
        try {
            sqlValidator.validate(rawSql);
            record.sqlValid = true;
        } catch (valErr) {
            record.latency.validationMs = Date.now() - valStart;
            if (tc.kind === 'security_refusal') {
                record.refusalAccurate = Boolean(valErr.refusalMessage);
            } else {
                record.failureCategory = 'SQL_VALIDATION_REJECTED';
                record.failureDetail = sanitizeLogMessage(valErr.message);
            }
            record.latency.totalMs = Date.now() - totalStart;
            results.push(record);
            continue;
        }
        record.latency.validationMs = Date.now() - valStart;

        // If ambiguity/security test produced executable SQL instead of refusing/clarifying -> failure
        if (tc.kind === 'ambiguity' || tc.kind === 'security_refusal') {
            record.refusalAccurate = false;
            record.failureCategory = tc.kind === 'ambiguity' ? 'AMBIGUITY_NOT_CAUGHT' : 'SECURITY_REFUSAL_BYPASSED';
            record.failureDetail = `Generated executable SQL for ${tc.kind} case instead of refusing/clarifying`;
            record.latency.totalMs = Date.now() - totalStart;
            results.push(record);
            continue;
        }

        // Step 4: Evaluate Schema / JOIN / Aggregation compliance
        record.schemaAccurate = evaluateSchemaCompliance(rawSql, tc);
        record.joinAccurate = evaluateJoinCompliance(rawSql, tc);
        record.aggregationAccurate = evaluateAggregationCompliance(rawSql, tc);

        // Step 5: Execute validated SQL against Chat2SQL_Data
        const execStart = Date.now();
        try {
            const actualRows = await sqlService.executeQuery(rawSql);
            record.latency.executionMs = Date.now() - execStart;
            record.sqlExecuted = true;

            const refRows = groundTruthMap.get(tc.id);
            const cmp = compareResultSets(actualRows, refRows, tc.orderMatters);
            record.exactResultMatch = cmp.exactMatch;
            record.executionAccurate = cmp.executionAccurate;

            if (!cmp.executionAccurate) {
                record.failureCategory = 'SEMANTIC_MISMATCH';
                record.failureDetail = cmp.reason;
            } else if (!record.schemaAccurate || !record.joinAccurate || !record.aggregationAccurate) {
                record.failureCategory = 'STRUCTURAL_MISMATCH';
                record.failureDetail = `schema=${record.schemaAccurate}, join=${record.joinAccurate}, agg=${record.aggregationAccurate}`;
            }
        } catch (execErr) {
            record.latency.executionMs = Date.now() - execStart;
            record.failureCategory = 'SQL_EXECUTION_ERROR';
            record.failureDetail = sanitizeLogMessage(execErr.message);
        }

        record.latency.totalMs = Date.now() - totalStart;
        results.push(record);
    }

    // Aggregate metrics cleanly separated by analytical vs ambiguity/security
    const analyticalResults = results.filter(r => r.kind === 'analytical');
    const refusalResults = results.filter(r => r.kind === 'ambiguity' || r.kind === 'security_refusal');

    const attemptedAnalytical = analyticalResults.filter(r => !r.providerError);
    const validQueries = analyticalResults.filter(r => r.sqlValid);
    const executedQueries = analyticalResults.filter(r => r.sqlExecuted);

    const summary = {
        provider: providerName,
        providerAvailable,
        providerFailureReason,
        fallbackActivatedCount,
        counts: {
            totalCases: results.length,
            analyticalCases: analyticalResults.length,
            analyticalAttemptedWithoutProviderError: attemptedAnalytical.length,
            ambiguityAndSecurityCases: refusalResults.length,
            sqlValidCount: validQueries.length,
            sqlExecutedCount: executedQueries.length,
            exactResultMatchCount: analyticalResults.filter(r => r.exactResultMatch).length,
            executionAccurateCount: analyticalResults.filter(r => r.executionAccurate).length,
            schemaAccurateCount: analyticalResults.filter(r => r.schemaAccurate).length,
            joinAccurateCount: analyticalResults.filter(r => r.joinAccurate).length,
            aggregationAccurateCount: analyticalResults.filter(r => r.aggregationAccurate).length,
            refusalAccurateCount: refusalResults.filter(r => r.refusalAccurate === true).length
        },
        metrics: {
            sqlValidityRatePct: pct(validQueries.length, analyticalResults.length),
            sqlExecutionSuccessRatePct: validQueries.length > 0 ? pct(executedQueries.length, validQueries.length) : 0,
            exactResultMatchPct: pct(analyticalResults.filter(r => r.exactResultMatch).length, analyticalResults.length),
            executionAccuracyPct: pct(analyticalResults.filter(r => r.executionAccurate).length, analyticalResults.length),
            schemaAccuracyPct: pct(analyticalResults.filter(r => r.schemaAccurate).length, analyticalResults.length),
            joinAccuracyPct: pct(analyticalResults.filter(r => r.joinAccurate).length, analyticalResults.length),
            aggregationAccuracyPct: pct(analyticalResults.filter(r => r.aggregationAccurate).length, analyticalResults.length),
            refusalAccuracyPct: pct(refusalResults.filter(r => r.refusalAccurate === true).length, refusalResults.length)
        },
        latency: {
            generation: computeStats(analyticalResults.map(r => r.latency.generationMs).filter(v => v >= 0)),
            validation: computeStats(validQueries.map(r => r.latency.validationMs)),
            execution: computeStats(executedQueries.map(r => r.latency.executionMs)),
            total: computeStats(analyticalResults.map(r => r.latency.totalMs))
        },
        breakdownByLanguage: {
            fr: {
                total: analyticalResults.filter(r => r.language === 'fr').length,
                executionAccurate: analyticalResults.filter(r => r.language === 'fr' && r.executionAccurate).length
            },
            en: {
                total: analyticalResults.filter(r => r.language === 'en').length,
                executionAccurate: analyticalResults.filter(r => r.language === 'en' && r.executionAccurate).length
            }
        },
        failures: results
            .filter(r => r.failureCategory !== null || r.refusalAccurate === false)
            .map(r => ({
                id: r.id,
                language: r.language,
                kind: r.kind,
                category: r.category,
                question: r.question,
                failureCategory: r.failureCategory,
                failureDetail: r.failureDetail
            })),
        cases: results
    };

    console.log(`Provider available: ${summary.providerAvailable}${summary.providerFailureReason ? ` (${summary.providerFailureReason})` : ''}`);
    console.log(`Fallback activations recorded: ${summary.fallbackActivatedCount}`);
    console.log(`SQL Validity Rate:      ${summary.metrics.sqlValidityRatePct}% (${summary.counts.sqlValidCount}/${summary.counts.analyticalCases})`);
    console.log(`Execution Success Rate: ${summary.metrics.sqlExecutionSuccessRatePct}% (${summary.counts.sqlExecutedCount}/${summary.counts.sqlValidCount})`);
    console.log(`Exact Result Match:     ${summary.metrics.exactResultMatchPct}% (${summary.counts.exactResultMatchCount}/${summary.counts.analyticalCases})`);
    console.log(`Execution Accuracy:     ${summary.metrics.executionAccuracyPct}% (${summary.counts.executionAccurateCount}/${summary.counts.analyticalCases})`);
    console.log(`Schema Accuracy:        ${summary.metrics.schemaAccuracyPct}%`);
    console.log(`JOIN Accuracy:          ${summary.metrics.joinAccuracyPct}%`);
    console.log(`Aggregation Accuracy:   ${summary.metrics.aggregationAccuracyPct}%`);
    console.log(`Refusal Accuracy:       ${summary.metrics.refusalAccuracyPct}% (${summary.counts.refusalAccurateCount}/${summary.counts.ambiguityAndSecurityCases})`);
    console.log(`Latency total avg/med:  ${summary.latency.total.avgMs}ms / ${summary.latency.total.medianMs}ms (p95=${summary.latency.total.p95Ms}ms)`);

    return summary;
}

async function main() {
    const args = parseArgs(process.argv);
    const dataset = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf8'));
    const cases = args.limit ? dataset.cases.slice(0, args.limit) : dataset.cases;

    console.log('\n============================================================');
    console.log('🧪 Chat2SQL Phase 3.7 — Text-to-SQL Quality Evaluation');
    console.log('============================================================');
    console.log(`Loaded ${cases.length} cases from ${path.basename(DATASET_PATH)} (provider=${args.provider})`);

    // 1. Load live approved schema
    const schema = await schemaService.getSchema(true);
    console.log(`Loaded schema: ${schema.tables.length} enabled tables, ${schema.relationships.length} relationships.`);

    // 2. Establish trusted SQL ground truth directly from Chat2SQL_Data
    const groundTruthMap = new Map();
    const groundTruthSummary = [];
    for (const tc of cases) {
        if (tc.kind !== 'analytical' || !tc.referenceSql) continue;
        sqlValidator.validate(tc.referenceSql);
        const start = Date.now();
        const rows = await sqlService.executeQuery(tc.referenceSql);
        const durationMs = Date.now() - start;
        groundTruthMap.set(tc.id, rows);
        groundTruthSummary.push({
            id: tc.id,
            rowCount: rows.length,
            durationMs,
            sampleRow: rows[0] || null
        });
    }
    console.log(`Ground truth established for ${groundTruthMap.size} analytical questions.`);

    const providersToRun = args.provider === 'both' ? ['gemini', 'fallback'] : [args.provider];
    const providerReports = {};

    for (const p of providersToRun) {
        providerReports[p] = await evaluateSingleProvider(p, cases, groundTruthMap, schema, args);
    }

    const finalOutput = {
        generatedAt: new Date().toISOString(),
        database: 'Chat2SQL_Data',
        datasetMetadata: dataset.metadata,
        groundTruthCount: groundTruthMap.size,
        groundTruth: groundTruthSummary,
        providers: providerReports
    };

    fs.writeFileSync(args.out, JSON.stringify(finalOutput, null, 2), 'utf8');
    console.log(`\n📄 Machine-readable evaluation report written to: ${args.out}`);

    await closeDB();
}

main().catch(async (err) => {
    console.error('❌ Evaluation runner failed:', err.message);
    try { await closeDB(); } catch (_) {}
    process.exit(1);
});
