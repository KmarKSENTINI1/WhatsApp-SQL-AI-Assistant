/**
 * Utilities for safe operational logging without leaking SQL literals,
 * user questions, API keys, tokens, passwords, or PII.
 */

/**
 * Classifies an SQL query structurally for safe observability logs
 * without exposing raw SQL text or literal values.
 *
 * @param {string} sql
 * @returns {{ category: string, length: number, hasCTE: boolean, hasJoin: boolean, hasWhere: boolean, hasGroupBy: boolean, hasOrderBy: boolean }}
 */
function classifySQLForLog(sql) {
  if (!sql || typeof sql !== 'string') {
    return {
      category: 'EMPTY',
      length: 0,
      hasCTE: false,
      hasJoin: false,
      hasWhere: false,
      hasGroupBy: false,
      hasOrderBy: false
    };
  }

  // Strip string literals and comments before structural classification
  const scrubbed = sql
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:''|[^'])*'/g, "''");

  const upper = scrubbed.trim().toUpperCase();
  const hasCTE = /^WITH\b/.test(upper);
  const isSelect = /^(WITH|SELECT)\b/.test(upper);
  const hasJoin = /\bJOIN\b/.test(upper);
  const hasWhere = /\bWHERE\b/.test(upper);
  const hasGroupBy = /\bGROUP\s+BY\b/.test(upper);
  const hasOrderBy = /\bORDER\s+BY\b/.test(upper);
  const hasTop = /\bSELECT\s+(DISTINCT\s+)?TOP\s+\d+\b/.test(upper);
  const hasAggregate = /\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/.test(upper);

  let category = 'OTHER';
  if (!isSelect) {
    category = 'NON_SELECT';
  } else if (hasCTE) {
    category = 'CTE_SELECT';
  } else if (hasTop && hasGroupBy) {
    category = 'TOP_N_GROUPED_SELECT';
  } else if (hasGroupBy) {
    category = 'GROUPED_SELECT';
  } else if (hasAggregate) {
    category = 'AGGREGATE_SELECT';
  } else {
    category = 'SELECT';
  }

  return {
    category,
    length: sql.length,
    hasCTE,
    hasJoin,
    hasWhere,
    hasGroupBy,
    hasOrderBy
  };
}

/**
 * Redacts potential secrets, bearer tokens, query keys, and quoted literals from log strings.
 *
 * @param {string} message
 * @param {number} [maxLen=250]
 * @returns {string}
 */
function sanitizeLogMessage(message, maxLen = 250) {
  if (!message || typeof message !== 'string') {
    return 'Unknown error';
  }

  let safe = message
    .replace(/([?&](?:key|api_key|access_token|token|verify_token|password|secret)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,}|EAA[0-9A-Za-z]{16,})\b/g, '[REDACTED_KEY]')
    .replace(/'(?:''|[^']){1,200}'/g, "'[REDACTED]'");

  if (safe.length > maxLen) {
    safe = `${safe.slice(0, maxLen)}...`;
  }

  return safe;
}

module.exports = {
  classifySQLForLog,
  sanitizeLogMessage
};

