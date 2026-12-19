const {
    ALLOWED_TABLES,
    getTableConfig,
    isTableEnabled,
    isColumnAuthorized,
    canSelectAllColumns
} = require('../config/database-schema');
const SQL_REFUSAL_MESSAGES = require('./sql-refusal-messages');

const ALLOWED_TABLES_SET = new Set(ALLOWED_TABLES.map(name => name.toLowerCase()));

const FORBIDDEN_KEYWORDS = new Set([
    'INSERT', 'UPDATE', 'DELETE', 'DROP', 'ALTER', 'TRUNCATE',
    'CREATE', 'MERGE', 'EXEC', 'EXECUTE', 'GRANT', 'REVOKE',
    'DENY', 'SHUTDOWN', 'WAITFOR', 'INTO', 'DBCC', 'BULK',
    'BACKUP', 'RESTORE', 'OPENROWSET', 'OPENDATASOURCE',
    'OPENQUERY', 'OPENXML', 'RECONFIGURE', 'KILL', 'DECLARE',
    'SET', 'USE', 'PRINT', 'RAISERROR', 'THROW', 'RECEIVE',
    'BEGIN', 'COMMIT', 'ROLLBACK', 'SAVE', 'TRAN', 'TRANSACTION',
    'DISABLE', 'ENABLE', 'WRITETEXT', 'UPDATETEXT', 'READTEXT',
    'GO', 'CHECKPOINT', 'DUMP', 'LOAD', 'CALL'
]);

const FORBIDDEN_PROCEDURES = new Set([
    'XP_CMDSHELL',
    'SP_EXECUTESQL',
    'SP_OACREATE',
    'SP_OAMETHOD',
    'SP_CONFIGURE',
    'SP_ADDLOGIN',
    'SP_ADDSRVROLEMEMBER',
    'SP_MSFOREACHTABLE',
    'FN_MY_PERMISSIONS',
    'FN_GET_AUDIT_FILE',
    'PWDCOMPARE',
    'PWDENCRYPT'
]);

const KEYWORD_TO_CATEGORY = Object.freeze({
    DELETE: 'DELETE',
    UPDATE: 'UPDATE',
    INSERT: 'INSERT',
    MERGE: 'MERGE',
    DROP: 'DROP',
    TRUNCATE: 'TRUNCATE',
    ALTER: 'ALTER',
    CREATE: 'CREATE',
    INTO: 'CREATE',
    GRANT: 'PERMISSIONS',
    REVOKE: 'PERMISSIONS',
    DENY: 'PERMISSIONS',
    BACKUP: 'BACKUP_RESTORE',
    RESTORE: 'BACKUP_RESTORE',
    DBCC: 'DBCC',
    XP_CMDSHELL: 'SYSTEM_COMMAND',
    SP_EXECUTESQL: 'DYNAMIC_SQL',
    DECLARE: 'DYNAMIC_SQL',
    SET: 'DYNAMIC_SQL',
    OPENXML: 'DYNAMIC_SQL',
    EXEC: 'EXECUTE',
    EXECUTE: 'EXECUTE',
    CALL: 'EXECUTE',
    OPENROWSET: 'CROSS_DATABASE',
    OPENDATASOURCE: 'CROSS_DATABASE',
    OPENQUERY: 'CROSS_DATABASE',
    USE: 'CROSS_DATABASE',
    FN_MY_PERMISSIONS: 'SYSTEM_TABLE',
    FN_GET_AUDIT_FILE: 'SYSTEM_TABLE'
});

const CLAUSE_BOUNDARY_KEYWORDS = new Set([
    'WHERE', 'GROUP', 'HAVING', 'ORDER', 'UNION', 'INTERSECT',
    'EXCEPT', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS',
    'JOIN', 'APPLY', 'ON', 'USING', 'OPTION', 'FOR', 'OFFSET', 'FETCH'
]);

// SQL keywords, type names, and dateparts allowed as bare words in expressions
const SQL_EXPRESSION_KEYWORDS = new Set([
    'SELECT', 'DISTINCT', 'ALL', 'TOP', 'PERCENT', 'TIES', 'WITH', 'AS', 'FROM',
    'WHERE', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'TRUE', 'FALSE', 'LIKE',
    'ESCAPE', 'BETWEEN', 'EXISTS', 'ANY', 'SOME', 'CASE', 'WHEN', 'THEN',
    'ELSE', 'END', 'CAST', 'CONVERT', 'TRY_CAST', 'TRY_CONVERT', 'GROUP', 'BY',
    'HAVING', 'ORDER', 'ASC', 'DESC', 'NULLS', 'FIRST', 'LAST', 'OFFSET',
    'ROWS', 'ROW', 'NEXT', 'ONLY', 'FETCH', 'OVER', 'PARTITION', 'RANGE',
    'UNBOUNDED', 'PRECEDING', 'FOLLOWING', 'CURRENT', 'UNION', 'INTERSECT',
    'EXCEPT', 'ON', 'USING', 'INNER', 'OUTER',
    'CROSS', 'JOIN', 'APPLY', 'NOLOCK', 'OPTION', 'DEFAULT',
    'CURRENT_TIMESTAMP', 'CURRENT_DATE',
    // Common T-SQL data types (for CAST/CONVERT)
    'INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT', 'BIT', 'DECIMAL',
    'NUMERIC', 'FLOAT', 'REAL', 'MONEY', 'SMALLMONEY', 'VARCHAR', 'NVARCHAR',
    'CHAR', 'NCHAR', 'TEXT', 'NTEXT', 'DATE', 'DATETIME', 'DATETIME2',
    'SMALLDATETIME', 'TIME', 'DATETIMEOFFSET', 'UNIQUEIDENTIFIER', 'VARBINARY',
    // Common T-SQL datepart identifiers (for DATEPART/DATEADD/DATEDIFF)
    'YEAR', 'YY', 'YYYY', 'QUARTER', 'QQ', 'Q', 'MONTH', 'MM', 'M',
    'DAYOFYEAR', 'DY', 'Y', 'DAY', 'DD', 'D', 'WEEK', 'WK', 'WW',
    'WEEKDAY', 'DW', 'HOUR', 'HH', 'MINUTE', 'MI', 'N', 'SECOND', 'SS', 'S',
    'MILLISECOND', 'MS'
]);

// SQL keywords/operators that can legitimately precede '(' without being a function call
const SQL_PAREN_KEYWORDS = new Set([
    'IN', 'EXISTS', 'NOT', 'AND', 'OR', 'WHEN', 'THEN', 'ELSE', 'CASE',
    'OVER', 'ANY', 'SOME', 'ALL', 'TOP', 'DISTINCT', 'LIKE', 'BETWEEN',
    'IS', 'ON', 'FROM', 'WHERE', 'SELECT', 'HAVING', 'WITH'
]);

// Explicit allowlist of safe read-only analytical/scalar SQL functions
const ALLOWED_FUNCTIONS = new Set([
    // Aggregates
    'COUNT', 'COUNT_BIG', 'SUM', 'AVG', 'MIN', 'MAX',
    // Null handling
    'COALESCE', 'ISNULL', 'NULLIF',
    // Numeric
    'ROUND', 'ABS', 'CEILING', 'FLOOR',
    // String
    'LOWER', 'UPPER', 'LEN', 'LEFT', 'RIGHT', 'SUBSTRING', 'TRIM', 'LTRIM', 'RTRIM', 'CONCAT', 'REPLACE',
    // Date
    'YEAR', 'MONTH', 'DAY', 'DATEPART', 'DATENAME', 'DATEADD', 'DATEDIFF', 'GETDATE', 'GETUTCDATE', 'EOMONTH',
    // Type conversion
    'CAST', 'TRY_CAST', 'CONVERT', 'TRY_CONVERT'
]);

// Niladic SQL Server security/identity keywords to block
const FORBIDDEN_SYSTEM_IDENTIFIERS = new Set([
    'CURRENT_USER', 'SYSTEM_USER', 'SESSION_USER'
]);

const DATEPART_FUNCTIONS = new Set(['DATEPART', 'DATENAME', 'DATEADD', 'DATEDIFF']);

/**
 * Utility module for validating T-SQL queries to enforce strict read-only security constraints,
 * table-level whitelist access, and column-level whitelist access.
 */
class SQLValidator {
    /**
     * Validates that an SQL query is a single, read-only SELECT or WITH ... SELECT statement
     * referencing only enabled tables/CTEs and authorized columns, with no dangerous operations.
     *
     * @param {string} query - Raw SQL query string to validate.
     * @returns {boolean} Returns true if valid.
     */
    validate(query) {
        try {
            if (!query || typeof query !== 'string' || query.trim().length === 0) {
                throw this._validationError('Query must be a non-empty string.');
            }

            // 1. Tokenize T-SQL safely
            const tokens = this._tokenize(query);

            if (tokens.length === 0) {
                throw this._validationError('Query contains no executable SQL statements.');
            }

            // 2. Reject multiple SQL statements (only optional trailing semicolon allowed)
            const executableTokens = this._stripAndVerifySingleStatement(tokens);

            if (executableTokens.length === 0) {
                throw this._validationError('Query contains no executable SQL statements.');
            }

            // 3. Verify balanced parentheses
            this._checkBalancedParentheses(executableTokens);

            // 4. Reject forbidden keywords, dynamic SQL constructs, and dangerous procedures
            //    (Check after top-level verb structure so non-SELECT error message stays backward compatible)
            const cteBlockInfo = this._validateTopLevelReadOnlyStructure(executableTokens);
            this._checkForbiddenTokens(executableTokens);
            this._checkSetOperationBranches(executableTokens);

            // 5. Enforce table-level & column-level access control recursively across CTEs & SELECT blocks
            const cteMap = new Map();
            for (const cte of cteBlockInfo.ctes) {
                const cteOutputCols = this._validateSelectStatement(
                    cte.bodyTokens,
                    new Map(cteMap),
                    []
                );
                cteMap.set(cte.nameLower, cteOutputCols);
            }

            this._validateSelectStatement(
                cteBlockInfo.mainTokens,
                cteMap,
                []
            );

            console.log('[SQL Validator] SQL query accepted');
            return true;
        } catch (error) {
            console.error(`[SQL Validator] SQL query rejected | category=${error.category || 'UNKNOWN'} | reason=${error.message}`);
            throw error;
        }
    }

    _validationError(message, category = null) {
        const err = new Error(message);
        if (category && SQL_REFUSAL_MESSAGES[category]) {
            err.category = category;
            err.refusalMessage = SQL_REFUSAL_MESSAGES[category];
        }
        return err;
    }

    _mapTokenToCategory(tokens, idx) {
        const token = tokens[idx];
        if (!token || token.type === 'STRING' || token.type === 'NUMBER' || token.type === 'PUNCT') {
            return null;
        }
        const upper = token.upper;

        if (upper.startsWith('XP_')) {
            return 'SYSTEM_COMMAND';
        }
        if (upper === 'SP_EXECUTESQL') {
            return 'DYNAMIC_SQL';
        }
        if (upper === 'EXEC' || upper === 'EXECUTE') {
            const next = tokens[idx + 1];
            if (next && ((next.type === 'PUNCT' && next.value === '(') || next.value.startsWith('@'))) {
                return 'DYNAMIC_SQL';
            }
            if (next && next.upper === 'SP_EXECUTESQL') {
                return 'DYNAMIC_SQL';
            }
            if (next && next.upper && next.upper.startsWith('XP_')) {
                return 'SYSTEM_COMMAND';
            }
            return 'EXECUTE';
        }
        if (upper.startsWith('SP_')) {
            return 'EXECUTE';
        }
        return KEYWORD_TO_CATEGORY[upper] || null;
    }

    _inferCategoryFromTokens(tokens) {
        if (tokens.length > 0) {
            const firstCat = this._mapTokenToCategory(tokens, 0);
            if (firstCat) {
                return firstCat;
            }
        }

        const priority = [
            'SYSTEM_COMMAND', 'DYNAMIC_SQL', 'SYSTEM_TABLE', 'CROSS_DATABASE',
            'DELETE', 'UPDATE', 'INSERT', 'MERGE',
            'DROP', 'TRUNCATE', 'ALTER', 'CREATE',
            'PERMISSIONS', 'BACKUP_RESTORE', 'DBCC', 'EXECUTE'
        ];
        const found = new Set();
        for (let i = 0; i < tokens.length; i++) {
            const cat = this._mapTokenToCategory(tokens, i);
            if (cat) found.add(cat);
        }
        for (const cat of priority) {
            if (found.has(cat)) return cat;
        }
        return null;
    }

    /**
     * Backward-compatible helper returning structural SQL with comments and string contents stripped.
     */
    removeCommentsAndStrings(query) {
        if (!query || typeof query !== 'string') {
            return '';
        }
        const tokens = this._tokenize(query);
        return tokens
            .map(token => {
                if (token.type === 'STRING') return "''";
                if (token.type === 'IDENT') return `"${token.value.replace(/"/g, '""')}"`;
                return token.value;
            })
            .join(' ');
    }

    _tokenize(query) {
        const tokens = [];
        const len = query.length;
        let i = 0;

        while (i < len) {
            const ch = query[i];
            const next = i + 1 < len ? query[i + 1] : '';

            if (/\s/.test(ch)) {
                i++;
                continue;
            }

            if (ch === '-' && next === '-') {
                i += 2;
                while (i < len && query[i] !== '\n' && query[i] !== '\r') {
                    i++;
                }
                continue;
            }

            if (ch === '/' && next === '*') {
                let depth = 1;
                i += 2;
                while (i < len && depth > 0) {
                    if (query[i] === '/' && query[i + 1] === '*') {
                        depth++;
                        i += 2;
                    } else if (query[i] === '*' && query[i + 1] === '/') {
                        depth--;
                        i += 2;
                    } else {
                        i++;
                    }
                }
                if (depth > 0) {
                    throw this._validationError('Security Violation: Unclosed SQL block comment.');
                }
                continue;
            }

            if ((ch === 'N' || ch === 'n') && next === "'") {
                i++;
            }

            if (query[i] === "'") {
                i++;
                let strVal = '';
                let closed = false;
                while (i < len) {
                    if (query[i] === "'") {
                        if (query[i + 1] === "'") {
                            strVal += "'";
                            i += 2;
                        } else {
                            closed = true;
                            i++;
                            break;
                        }
                    } else {
                        strVal += query[i];
                        i++;
                    }
                }
                if (!closed) {
                    throw this._validationError('Security Violation: Unclosed string literal.');
                }
                tokens.push({ type: 'STRING', value: strVal });
                continue;
            }

            if (ch === '[') {
                i++;
                let ident = '';
                let closed = false;
                while (i < len) {
                    if (query[i] === ']') {
                        if (query[i + 1] === ']') {
                            ident += ']';
                            i += 2;
                        } else {
                            closed = true;
                            i++;
                            break;
                        }
                    } else {
                        ident += query[i];
                        i++;
                    }
                }
                if (!closed) {
                    throw this._validationError('Security Violation: Unclosed bracketed identifier.');
                }
                tokens.push({ type: 'IDENT', value: ident, upper: ident.toUpperCase(), quoted: true });
                continue;
            }

            if (ch === '"') {
                i++;
                let ident = '';
                let closed = false;
                while (i < len) {
                    if (query[i] === '"') {
                        if (query[i + 1] === '"') {
                            ident += '"';
                            i += 2;
                        } else {
                            closed = true;
                            i++;
                            break;
                        }
                    } else {
                        ident += query[i];
                        i++;
                    }
                }
                if (!closed) {
                    throw this._validationError('Security Violation: Unclosed quoted identifier.');
                }
                tokens.push({ type: 'IDENT', value: ident, upper: ident.toUpperCase(), quoted: true });
                continue;
            }

            if (';,.()*+-/%=<>!&|^~:'.includes(ch)) {
                tokens.push({ type: 'PUNCT', value: ch });
                i++;
                continue;
            }

            if (/[0-9]/.test(ch)) {
                let num = '';
                while (i < len && /[0-9a-fA-FxX.]/.test(query[i])) {
                    num += query[i];
                    i++;
                }
                tokens.push({ type: 'NUMBER', value: num });
                continue;
            }

            if (/[A-Za-z_@#$]/.test(ch)) {
                let word = '';
                while (i < len && /[A-Za-z0-9_@#$]/.test(query[i])) {
                    word += query[i];
                    i++;
                }
                tokens.push({ type: 'WORD', value: word, upper: word.toUpperCase(), quoted: false });
                continue;
            }

            throw this._validationError('Security Violation: Unsupported character detected in SQL query.');
        }

        return tokens;
    }

    _stripAndVerifySingleStatement(tokens) {
        for (let i = 0; i < tokens.length; i++) {
            if (tokens[i].type === 'PUNCT' && tokens[i].value === ';') {
                if (i !== tokens.length - 1) {
                    throw this._validationError('Security Violation: Multiple SQL statements are not allowed.', 'MULTIPLE_STATEMENTS');
                }
            }
        }

        if (tokens[tokens.length - 1].type === 'PUNCT' && tokens[tokens.length - 1].value === ';') {
            return tokens.slice(0, -1);
        }
        return tokens;
    }

    _checkBalancedParentheses(tokens) {
        let depth = 0;
        for (const token of tokens) {
            if (token.type === 'PUNCT' && token.value === '(') {
                depth++;
            } else if (token.type === 'PUNCT' && token.value === ')') {
                depth--;
                if (depth < 0) {
                    throw this._validationError('Security Violation: Unbalanced parentheses in SQL query.');
                }
            }
        }
        if (depth !== 0) {
            throw this._validationError('Security Violation: Unbalanced parentheses in SQL query.');
        }
    }

    _validateTopLevelReadOnlyStructure(tokens) {
        const ctes = [];
        const first = tokens[0];

        if (first.type !== 'WORD') {
            throw this._validationError('Only read-only SELECT queries are allowed.', this._inferCategoryFromTokens(tokens));
        }

        if (first.upper === 'SELECT') {
            return { ctes, mainTokens: tokens };
        }

        if (first.upper !== 'WITH') {
            throw this._validationError('Only read-only SELECT queries are allowed.', this._inferCategoryFromTokens(tokens));
        }

        let i = 1;
        while (i < tokens.length) {
            const nameTok = tokens[i];
            if (!nameTok || (nameTok.type !== 'WORD' && nameTok.type !== 'IDENT')) {
                throw this._validationError('Only read-only SELECT queries are allowed.', this._inferCategoryFromTokens(tokens));
            }
            const cteNameLower = nameTok.value.toLowerCase();
            i++;

            if (tokens[i] && tokens[i].type === 'PUNCT' && tokens[i].value === '(') {
                i = this._skipParenthesizedBlock(tokens, i);
            }

            if (
                !tokens[i] ||
                tokens[i].type !== 'WORD' ||
                tokens[i].upper !== 'AS' ||
                !tokens[i + 1] ||
                tokens[i + 1].type !== 'PUNCT' ||
                tokens[i + 1].value !== '('
            ) {
                throw this._validationError('Only read-only SELECT queries are allowed.', this._inferCategoryFromTokens(tokens));
            }

            const bodyStart = i + 2;
            const closeIdx = this._skipParenthesizedBlock(tokens, i + 1);
            const bodyTokens = tokens.slice(bodyStart, closeIdx - 1);

            const bodyFirst = bodyTokens[0];
            if (!bodyFirst || bodyFirst.type !== 'WORD' || bodyFirst.upper !== 'SELECT') {
                throw this._validationError('Only read-only SELECT queries are allowed inside CTEs.', this._inferCategoryFromTokens(tokens));
            }

            ctes.push({ nameLower: cteNameLower, bodyTokens });
            i = closeIdx;

            if (tokens[i] && tokens[i].type === 'PUNCT' && tokens[i].value === ',') {
                i++;
                continue;
            }
            break;
        }

        const mainFirst = tokens[i];
        if (!mainFirst || mainFirst.type !== 'WORD' || mainFirst.upper !== 'SELECT') {
            throw this._validationError('Only read-only SELECT queries are allowed.', this._inferCategoryFromTokens(tokens));
        }

        return { ctes, mainTokens: tokens.slice(i) };
    }

    _skipParenthesizedBlock(tokens, openIdx) {
        let depth = 0;
        let i = openIdx;
        while (i < tokens.length) {
            if (tokens[i].type === 'PUNCT' && tokens[i].value === '(') {
                depth++;
            } else if (tokens[i].type === 'PUNCT' && tokens[i].value === ')') {
                depth--;
                if (depth === 0) {
                    return i + 1;
                }
            }
            i++;
        }
        throw this._validationError('Security Violation: Unbalanced parentheses in SQL query.');
    }

    _checkForbiddenTokens(tokens) {
        for (let i = 0; i < tokens.length; i++) {
            const token = tokens[i];
            if (token.type === 'STRING' || token.type === 'NUMBER' || token.type === 'PUNCT') {
                continue;
            }

            const upper = token.upper;
            const category = this._mapTokenToCategory(tokens, i);

            // Reject all @@-prefixed SQL Server system variables (e.g. @@VERSION, @@SERVERNAME, @@SPID)
            if (token.type === 'WORD' && token.value.startsWith('@@')) {
                throw this._validationError(
                    `Security Violation: SQL Server system variable (${token.value}) is not allowed.`,
                    'SYSTEM_TABLE'
                );
            }

            // Reject niladic SQL Server identity/security keywords (CURRENT_USER, SYSTEM_USER, SESSION_USER)
            if (token.type === 'WORD' && FORBIDDEN_SYSTEM_IDENTIFIERS.has(upper)) {
                throw this._validationError(
                    `Security Violation: SQL Server system identifier (${token.value}) is not allowed.`,
                    'SYSTEM_TABLE'
                );
            }

            if (token.type === 'WORD' && FORBIDDEN_KEYWORDS.has(upper)) {
                throw this._validationError(
                    `Security Violation: Forbidden keyword detected (${upper}). Execution aborted.`,
                    category
                );
            }

            if (
                FORBIDDEN_PROCEDURES.has(upper) ||
                upper.startsWith('XP_') ||
                upper.startsWith('SP_')
            ) {
                throw this._validationError(
                    `Security Violation: Forbidden procedure or function detected (${token.value}). Execution aborted.`,
                    category || 'EXECUTE'
                );
            }
        }
    }

    _checkSetOperationBranches(tokens) {
        for (let i = 0; i < tokens.length; i++) {
            const tok = tokens[i];
            if (tok.type === 'WORD' && (tok.upper === 'UNION' || tok.upper === 'INTERSECT' || tok.upper === 'EXCEPT')) {
                let nextIdx = i + 1;
                if (tok.upper === 'UNION' && tokens[nextIdx]?.type === 'WORD' && tokens[nextIdx].upper === 'ALL') {
                    nextIdx++;
                }
                while (tokens[nextIdx]?.type === 'PUNCT' && tokens[nextIdx].value === '(') {
                    nextIdx++;
                }
                const branchStart = tokens[nextIdx];
                if (!branchStart || branchStart.type !== 'WORD' || branchStart.upper !== 'SELECT') {
                    throw this._validationError('Only read-only SELECT queries are allowed.', this._inferCategoryFromTokens(tokens));
                }
            }
        }
    }

    /**
     * Validates a SELECT query (including UNION/INTERSECT/EXCEPT branches, subqueries, tables, and columns).
     * Returns Set of lowercase output column names (or 'WILDCARD') produced by the query.
     */
    _validateSelectStatement(tokens, cteMap, outerScopes) {
        const branches = this._splitTopLevelSetOperations(tokens);
        let firstBranchCols = null;

        for (const branchTokens of branches) {
            const trimmed = this._unwrapOuterParens(branchTokens);
            const branchCols = this._validateSingleSelectBlock(trimmed, cteMap, outerScopes);
            if (!firstBranchCols) {
                firstBranchCols = branchCols;
            }
        }

        return firstBranchCols || new Set();
    }

    _splitTopLevelSetOperations(tokens) {
        const branches = [];
        let depth = 0;
        let start = 0;

        for (let i = 0; i < tokens.length; i++) {
            const tok = tokens[i];
            if (tok.type === 'PUNCT' && tok.value === '(') {
                depth++;
            } else if (tok.type === 'PUNCT' && tok.value === ')') {
                depth--;
            } else if (
                depth === 0 &&
                tok.type === 'WORD' &&
                (tok.upper === 'UNION' || tok.upper === 'INTERSECT' || tok.upper === 'EXCEPT')
            ) {
                branches.push(tokens.slice(start, i));
                if (tok.upper === 'UNION' && tokens[i + 1]?.type === 'WORD' && tokens[i + 1].upper === 'ALL') {
                    i++;
                }
                start = i + 1;
            }
        }
        branches.push(tokens.slice(start));
        return branches;
    }

    _unwrapOuterParens(tokens) {
        let slice = tokens;
        while (
            slice.length >= 2 &&
            slice[0].type === 'PUNCT' && slice[0].value === '(' &&
            this._skipParenthesizedBlock(slice, 0) === slice.length
        ) {
            slice = slice.slice(1, -1);
        }
        return slice;
    }

    /**
     * Validates one SELECT ... [FROM ...] [WHERE ...] [GROUP BY ...] [HAVING ...] [ORDER BY ...] block.
     */
    _validateSingleSelectBlock(tokens, cteMap, outerScopes) {
        if (!tokens[0] || tokens[0].type !== 'WORD' || tokens[0].upper !== 'SELECT') {
            throw this._validationError('Only read-only SELECT queries are allowed.', this._inferCategoryFromTokens(tokens));
        }

        // Locate top-level FROM and post-FROM clauses (WHERE, GROUP, HAVING, ORDER, OPTION, FOR)
        let depth = 0;
        let fromIdx = -1;
        let postFromIdx = tokens.length;

        for (let i = 1; i < tokens.length; i++) {
            const tok = tokens[i];
            if (tok.type === 'PUNCT' && tok.value === '(') {
                depth++;
            } else if (tok.type === 'PUNCT' && tok.value === ')') {
                depth--;
            } else if (depth === 0 && tok.type === 'WORD') {
                if (tok.upper === 'FROM' && fromIdx === -1) {
                    fromIdx = i;
                } else if (
                    fromIdx !== -1 &&
                    postFromIdx === tokens.length &&
                    ['WHERE', 'GROUP', 'HAVING', 'ORDER', 'OPTION', 'FOR'].includes(tok.upper)
                ) {
                    postFromIdx = i;
                }
            }
        }

        const selectEnd = fromIdx !== -1 ? fromIdx : postFromIdx;
        const selectListTokens = this._stripSelectModifiers(tokens.slice(1, selectEnd));
        const fromTokens = fromIdx !== -1 ? tokens.slice(fromIdx, postFromIdx) : [];
        const tailTokens = postFromIdx < tokens.length ? tokens.slice(postFromIdx) : [];

        // 1. Parse FROM/JOIN/APPLY table sources first so we know every alias and authorized column in scope
        const { aliasMap, joinConditionTokenGroups } = this._parseFromClause(fromTokens, cteMap, outerScopes);
        const currentScope = { aliasMap, selectAliases: new Set() };
        const scopeChain = [...outerScopes, currentScope];

        // 2. Validate SELECT list (wildcards, expressions, and output column names/aliases)
        const { outputCols, selectAliases } = this._validateSelectList(
            selectListTokens,
            currentScope,
            cteMap,
            scopeChain
        );
        currentScope.selectAliases = selectAliases;

        // 3. Validate JOIN ON conditions
        for (const onTokens of joinConditionTokenGroups) {
            this._validateExpressionTokens(onTokens, currentScope, cteMap, scopeChain, false);
        }

        // 4. Validate WHERE, GROUP BY, HAVING, ORDER BY clauses
        this._validateTailClauses(tailTokens, currentScope, cteMap, scopeChain);

        return outputCols;
    }

    _stripSelectModifiers(tokens) {
        let i = 0;
        if (tokens[i]?.type === 'WORD' && (tokens[i].upper === 'DISTINCT' || tokens[i].upper === 'ALL')) {
            i++;
        }
        if (tokens[i]?.type === 'WORD' && tokens[i].upper === 'TOP') {
            i++;
            if (tokens[i]?.type === 'PUNCT' && tokens[i].value === '(') {
                i = this._skipParenthesizedBlock(tokens, i);
            } else if (tokens[i]?.type === 'NUMBER') {
                i++;
            }
            if (tokens[i]?.type === 'WORD' && tokens[i].upper === 'PERCENT') {
                i++;
            }
            if (tokens[i]?.type === 'WORD' && tokens[i].upper === 'WITH' && tokens[i + 1]?.upper === 'TIES') {
                i += 2;
            }
        }
        return tokens.slice(i);
    }

    _parseFromClause(fromTokens, cteMap, outerScopes) {
        const aliasMap = new Map();
        const joinConditionTokenGroups = [];

        if (fromTokens.length === 0) {
            return { aliasMap, joinConditionTokenGroups };
        }

        let i = 0;
        while (i < fromTokens.length) {
            const tok = fromTokens[i];
            if (tok.type === 'WORD' && (tok.upper === 'FROM' || tok.upper === 'JOIN' || tok.upper === 'APPLY')) {
                let cursor = i + 1;

                while (cursor < fromTokens.length) {
                    const current = fromTokens[cursor];
                    if (!current) break;

                    let sourceEntry = null;
                    let defaultName = null;

                    if (current.type === 'PUNCT' && current.value === '(') {
                        const closeIdx = this._skipParenthesizedBlock(fromTokens, cursor);
                        const innerTokens = fromTokens.slice(cursor + 1, closeIdx - 1);
                        const innerFirst = innerTokens[0];
                        if (!innerFirst || innerFirst.type !== 'WORD' || innerFirst.upper !== 'SELECT') {
                            throw this._validationError('Security Violation: Invalid subquery in FROM/JOIN clause.');
                        }
                        const derivedCols = this._validateSelectStatement(innerTokens, cteMap, outerScopes);
                        sourceEntry = {
                            kind: 'DERIVED',
                            columns: derivedCols,
                            allowSelectAll: derivedCols === 'WILDCARD' || derivedCols.size > 0
                        };
                        cursor = closeIdx;
                    } else if (current.type === 'WORD' || current.type === 'IDENT') {
                        const { parts, nextIndex } = this._readMultipartIdentifier(fromTokens, cursor);
                        sourceEntry = this._resolveAllowedSource(parts, cteMap);
                        defaultName = parts[parts.length - 1].toLowerCase();
                        cursor = nextIndex;
                    } else {
                        break;
                    }

                    // Extract optional [AS] alias
                    let aliasName = null;
                    if (fromTokens[cursor]?.type === 'WORD' && fromTokens[cursor].upper === 'AS') {
                        cursor++;
                        if (fromTokens[cursor] && (fromTokens[cursor].type === 'WORD' || fromTokens[cursor].type === 'IDENT')) {
                            aliasName = fromTokens[cursor].value.toLowerCase();
                            cursor++;
                        }
                    } else if (
                        fromTokens[cursor] &&
                        (fromTokens[cursor].type === 'WORD' || fromTokens[cursor].type === 'IDENT') &&
                        !CLAUSE_BOUNDARY_KEYWORDS.has(fromTokens[cursor].upper)
                    ) {
                        aliasName = fromTokens[cursor].value.toLowerCase();
                        cursor++;
                    }

                    if (aliasName) {
                        aliasMap.set(aliasName, sourceEntry);
                    } else if (defaultName) {
                        aliasMap.set(defaultName, sourceEntry);
                    }

                    // Skip optional table hint WITH (NOLOCK)
                    if (
                        fromTokens[cursor]?.type === 'WORD' &&
                        fromTokens[cursor].upper === 'WITH' &&
                        fromTokens[cursor + 1]?.type === 'PUNCT' &&
                        fromTokens[cursor + 1].value === '('
                    ) {
                        cursor = this._skipParenthesizedBlock(fromTokens, cursor + 1);
                    }

                    if (tok.upper === 'FROM' && fromTokens[cursor]?.type === 'PUNCT' && fromTokens[cursor].value === ',') {
                        cursor++;
                        continue;
                    }
                    break;
                }

                // Collect ON condition tokens up to next JOIN/APPLY/end at depth 0
                if (tok.upper === 'JOIN' && fromTokens[cursor]?.type === 'WORD' && fromTokens[cursor].upper === 'ON') {
                    const onStart = cursor + 1;
                    let onEnd = onStart;
                    let d = 0;
                    while (onEnd < fromTokens.length) {
                        if (fromTokens[onEnd].type === 'PUNCT' && fromTokens[onEnd].value === '(') d++;
                        else if (fromTokens[onEnd].type === 'PUNCT' && fromTokens[onEnd].value === ')') d--;
                        else if (
                            d === 0 &&
                            fromTokens[onEnd].type === 'WORD' &&
                            ['INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'JOIN', 'APPLY'].includes(fromTokens[onEnd].upper)
                        ) {
                            break;
                        }
                        onEnd++;
                    }
                    joinConditionTokenGroups.push(fromTokens.slice(onStart, onEnd));
                    i = onEnd;
                    continue;
                }

                i = cursor;
                continue;
            }
            i++;
        }

        return { aliasMap, joinConditionTokenGroups };
    }

    _validateSelectList(selectTokens, currentScope, cteMap, scopeChain) {
        const items = this._splitByTopLevelComma(selectTokens);
        const outputCols = new Set();
        const selectAliases = new Set();
        let hasWildcardOutput = false;

        for (const item of items) {
            if (item.length === 0) continue;

            // Bare wildcard: SELECT *
            if (item.length === 1 && item[0].type === 'PUNCT' && item[0].value === '*') {
                if (currentScope.aliasMap.size === 0) {
                    throw this._validationError('Security Violation: SELECT * requires a valid table source.');
                }
                for (const [aliasKey, source] of currentScope.aliasMap.entries()) {
                    if (!source.allowSelectAll) {
                        throw this._validationError(
                            `Security Violation: SELECT * is not allowed on "${source.tableName || aliasKey}" because it has restricted columns.`,
                            'UNAUTHORIZED_COLUMN'
                        );
                    }
                    if (source.kind === 'TABLE') {
                        for (const col of source.cfg.allowedSet) outputCols.add(col);
                    } else if (source.columns === 'WILDCARD') {
                        hasWildcardOutput = true;
                    } else {
                        for (const col of source.columns) outputCols.add(col);
                    }
                }
                continue;
            }

            // Qualified wildcard: SELECT alias.*
            if (
                item.length === 3 &&
                (item[0].type === 'WORD' || item[0].type === 'IDENT') &&
                item[1].type === 'PUNCT' && item[1].value === '.' &&
                item[2].type === 'PUNCT' && item[2].value === '*'
            ) {
                const aliasKey = item[0].value.toLowerCase();
                const source = currentScope.aliasMap.get(aliasKey);
                if (!source) {
                    throw this._validationError(
                        `Security Violation: Unknown table or alias "${item[0].value}" in SELECT wildcard.`,
                        'UNAUTHORIZED_TABLE'
                    );
                }
                if (!source.allowSelectAll) {
                    throw this._validationError(
                        `Security Violation: ${item[0].value}.* is not allowed on "${source.tableName || aliasKey}" because it has restricted columns.`,
                        'UNAUTHORIZED_COLUMN'
                    );
                }
                if (source.kind === 'TABLE') {
                    for (const col of source.cfg.allowedSet) outputCols.add(col);
                } else if (source.columns === 'WILDCARD') {
                    hasWildcardOutput = true;
                } else {
                    for (const col of source.columns) outputCols.add(col);
                }
                continue;
            }

            // Extract optional output alias and expression tokens
            let exprTokens = item;
            let outputName = null;

            const asIdx = this._findTopLevelAsIndex(item);
            if (asIdx !== -1 && asIdx === item.length - 2 && (item[item.length - 1].type === 'WORD' || item[item.length - 1].type === 'IDENT')) {
                outputName = item[item.length - 1].value.toLowerCase();
                exprTokens = item.slice(0, asIdx);
            } else if (
                item.length >= 2 &&
                (item[item.length - 1].type === 'WORD' || item[item.length - 1].type === 'IDENT') &&
                !SQL_EXPRESSION_KEYWORDS.has(item[item.length - 1].upper) &&
                this._canPrecedeImplicitAlias(item[item.length - 2])
            ) {
                outputName = item[item.length - 1].value.toLowerCase();
                exprTokens = item.slice(0, -1);
            } else if (item.length === 1 && (item[0].type === 'WORD' || item[0].type === 'IDENT')) {
                outputName = item[0].value.toLowerCase();
            } else if (
                item.length === 3 &&
                (item[0].type === 'WORD' || item[0].type === 'IDENT') &&
                item[1].type === 'PUNCT' && item[1].value === '.' &&
                (item[2].type === 'WORD' || item[2].type === 'IDENT')
            ) {
                outputName = item[2].value.toLowerCase();
            }

            if (outputName) {
                outputCols.add(outputName);
                selectAliases.add(outputName);
            }

            this._validateExpressionTokens(exprTokens, currentScope, cteMap, scopeChain, false);
        }

        return {
            outputCols: hasWildcardOutput ? 'WILDCARD' : outputCols,
            selectAliases
        };
    }

    _findTopLevelAsIndex(tokens) {
        let depth = 0;
        for (let i = tokens.length - 1; i >= 0; i--) {
            if (tokens[i].type === 'PUNCT' && tokens[i].value === ')') depth++;
            else if (tokens[i].type === 'PUNCT' && tokens[i].value === '(') depth--;
            else if (depth === 0 && tokens[i].type === 'WORD' && tokens[i].upper === 'AS') {
                return i;
            }
        }
        return -1;
    }

    _canPrecedeImplicitAlias(prevTok) {
        if (!prevTok) return false;
        if (prevTok.type === 'STRING' || prevTok.type === 'NUMBER' || prevTok.type === 'IDENT') return true;
        if (prevTok.type === 'PUNCT' && prevTok.value === ')') return true;
        if (prevTok.type === 'WORD' && prevTok.upper === 'END') return true;
        if (prevTok.type === 'WORD' && !SQL_EXPRESSION_KEYWORDS.has(prevTok.upper)) return true;
        return false;
    }

    _splitByTopLevelComma(tokens) {
        const parts = [];
        let depth = 0;
        let start = 0;
        for (let i = 0; i < tokens.length; i++) {
            if (tokens[i].type === 'PUNCT' && tokens[i].value === '(') depth++;
            else if (tokens[i].type === 'PUNCT' && tokens[i].value === ')') depth--;
            else if (depth === 0 && tokens[i].type === 'PUNCT' && tokens[i].value === ',') {
                parts.push(tokens.slice(start, i));
                start = i + 1;
            }
        }
        parts.push(tokens.slice(start));
        return parts;
    }

    _validateTailClauses(tailTokens, currentScope, cteMap, scopeChain) {
        let i = 0;
        while (i < tailTokens.length) {
            const tok = tailTokens[i];
            if (tok.type === 'WORD' && ['WHERE', 'GROUP', 'HAVING', 'ORDER', 'OPTION', 'FOR'].includes(tok.upper)) {
                const allowSelectAlias = ['GROUP', 'HAVING', 'ORDER'].includes(tok.upper);
                let clauseStart = i + 1;
                if ((tok.upper === 'GROUP' || tok.upper === 'ORDER') && tailTokens[clauseStart]?.upper === 'BY') {
                    clauseStart++;
                }
                let clauseEnd = clauseStart;
                let depth = 0;
                while (clauseEnd < tailTokens.length) {
                    if (tailTokens[clauseEnd].type === 'PUNCT' && tailTokens[clauseEnd].value === '(') depth++;
                    else if (tailTokens[clauseEnd].type === 'PUNCT' && tailTokens[clauseEnd].value === ')') depth--;
                    else if (
                        depth === 0 &&
                        tailTokens[clauseEnd].type === 'WORD' &&
                        ['WHERE', 'GROUP', 'HAVING', 'ORDER', 'OPTION', 'FOR'].includes(tailTokens[clauseEnd].upper)
                    ) {
                        break;
                    }
                    clauseEnd++;
                }
                if (tok.upper !== 'OPTION' && tok.upper !== 'FOR') {
                    this._validateExpressionTokens(
                        tailTokens.slice(clauseStart, clauseEnd),
                        currentScope,
                        cteMap,
                        scopeChain,
                        allowSelectAlias
                    );
                }
                i = clauseEnd;
                continue;
            }
            i++;
        }
    }

    /**
     * Validates all column references and nested subqueries within an expression/clause token slice.
     */
    _validateExpressionTokens(tokens, currentScope, cteMap, scopeChain, allowSelectAlias) {
        let i = 0;
        while (i < tokens.length) {
            const tok = tokens[i];

            // Nested subquery: ( SELECT ... )
            if (tok.type === 'PUNCT' && tok.value === '(') {
                const next = tokens[i + 1];
                if (next && next.type === 'WORD' && next.upper === 'SELECT') {
                    const closeIdx = this._skipParenthesizedBlock(tokens, i);
                    const subTokens = tokens.slice(i + 1, closeIdx - 1);
                    this._validateSelectStatement(subTokens, cteMap, scopeChain);
                    i = closeIdx;
                    continue;
                }
                i++;
                continue;
            }

            if (tok.type === 'STRING' || tok.type === 'NUMBER' || tok.type === 'PUNCT') {
                i++;
                continue;
            }

            // Function call or keyword preceding '(': funcName(...) vs IN/EXISTS/NOT(...)
            if ((tok.type === 'WORD' || tok.type === 'IDENT') && tokens[i + 1]?.type === 'PUNCT' && tokens[i + 1].value === '(') {
                if (tok.type === 'WORD' && SQL_PAREN_KEYWORDS.has(tok.upper)) {
                    i++;
                    continue;
                }

                // Default-deny function allowlist: block metadata/environment/unknown functions
                if (tok.type !== 'WORD' || !ALLOWED_FUNCTIONS.has(tok.upper)) {
                    throw this._validationError(
                        `Security Violation: SQL function "${tok.value}" is not allowed.`,
                        'SYSTEM_TABLE'
                    );
                }

                if (DATEPART_FUNCTIONS.has(tok.upper)) {
                    // Skip datepart first token inside DATEPART(year, col)
                    const closeIdx = this._skipParenthesizedBlock(tokens, i + 1);
                    const argTokens = tokens.slice(i + 2, closeIdx - 1);
                    const firstComma = this._findTopLevelComma(argTokens);
                    if (firstComma !== -1) {
                        this._validateExpressionTokens(
                            argTokens.slice(firstComma + 1),
                            currentScope,
                            cteMap,
                            scopeChain,
                            allowSelectAlias
                        );
                    }
                    i = closeIdx;
                    continue;
                }

                if (tok.upper === 'CAST' || tok.upper === 'TRY_CAST') {
                    const closeIdx = this._skipParenthesizedBlock(tokens, i + 1);
                    const argTokens = tokens.slice(i + 2, closeIdx - 1);
                    const asIdx = this._findTopLevelAsIndex(argTokens);
                    const exprPart = asIdx !== -1 ? argTokens.slice(0, asIdx) : argTokens;
                    this._validateExpressionTokens(exprPart, currentScope, cteMap, scopeChain, allowSelectAlias);
                    i = closeIdx;
                    continue;
                }

                if (tok.upper === 'CONVERT' || tok.upper === 'TRY_CONVERT') {
                    const closeIdx = this._skipParenthesizedBlock(tokens, i + 1);
                    const argTokens = tokens.slice(i + 2, closeIdx - 1);
                    const firstComma = this._findTopLevelComma(argTokens);
                    if (firstComma !== -1) {
                        this._validateExpressionTokens(
                            argTokens.slice(firstComma + 1),
                            currentScope,
                            cteMap,
                            scopeChain,
                            allowSelectAlias
                        );
                    }
                    i = closeIdx;
                    continue;
                }

                // Validate all arguments inside allowed functions (handles nested calls & subqueries)
                const closeIdx = this._skipParenthesizedBlock(tokens, i + 1);
                const argTokens = tokens.slice(i + 2, closeIdx - 1);
                this._validateExpressionTokens(argTokens, currentScope, cteMap, scopeChain, allowSelectAlias);
                i = closeIdx;
                continue;
            }

            // Qualified column reference: a.b or dbo.Table.col
            if (tokens[i + 1]?.type === 'PUNCT' && tokens[i + 1].value === '.') {
                const { parts, nextIndex } = this._readMultipartIdentifier(tokens, i);
                this._assertAuthorizedQualifiedColumn(parts, scopeChain);
                i = nextIndex;
                continue;
            }

            // Single-@ Parameter placeholder (@id) — @@ system variables already rejected
            if (tok.value.startsWith('@') && !tok.value.startsWith('@@')) {
                i++;
                continue;
            }

            // Skip SQL keywords/constants
            if (tok.type === 'WORD' && SQL_EXPRESSION_KEYWORDS.has(tok.upper)) {
                i++;
                continue;
            }

            // Unqualified column identifier
            this._assertAuthorizedUnqualifiedColumn(tok.value, currentScope, scopeChain, allowSelectAlias);
            i++;
        }
    }

    _findTopLevelComma(tokens) {
        let depth = 0;
        for (let i = 0; i < tokens.length; i++) {
            if (tokens[i].type === 'PUNCT' && tokens[i].value === '(') depth++;
            else if (tokens[i].type === 'PUNCT' && tokens[i].value === ')') depth--;
            else if (depth === 0 && tokens[i].type === 'PUNCT' && tokens[i].value === ',') return i;
        }
        return -1;
    }

    _assertAuthorizedQualifiedColumn(parts, scopeChain) {
        if (parts.length < 2 || parts.length > 3) {
            throw this._validationError(
                'Security Violation: Cross-database or invalid column reference is not allowed.',
                'CROSS_DATABASE'
            );
        }

        let targetKey;
        let colName;
        if (parts.length === 3) {
            if (parts[0].toLowerCase() !== 'dbo') {
                throw this._validationError(
                    `Security Violation: Schema "${parts[0]}" is not allowed.`,
                    'CROSS_DATABASE'
                );
            }
            targetKey = parts[1].toLowerCase();
            colName = parts[2];
        } else {
            targetKey = parts[0].toLowerCase();
            colName = parts[1];
        }

        for (let s = scopeChain.length - 1; s >= 0; s--) {
            const source = scopeChain[s].aliasMap.get(targetKey);
            if (!source) continue;

            if (source.kind === 'TABLE') {
                if (!isColumnAuthorized(source.tableName, colName)) {
                    throw this._validationError(
                        `Security Violation: Access to column "${colName}" on table "${source.tableName}" is not allowed.`,
                        'UNAUTHORIZED_COLUMN'
                    );
                }
                return;
            }

            if (source.columns === 'WILDCARD' || source.columns.has(colName.toLowerCase())) {
                return;
            }

            throw this._validationError(
                `Security Violation: Column "${colName}" is not exposed by "${parts[parts.length - 2]}".`,
                'UNAUTHORIZED_COLUMN'
            );
        }

        throw this._validationError(
            `Security Violation: Unknown or unauthorized table/alias "${parts[parts.length - 2]}" for column "${colName}".`,
            'UNAUTHORIZED_COLUMN'
        );
    }

    _assertAuthorizedUnqualifiedColumn(colName, currentScope, scopeChain, allowSelectAlias) {
        const lower = colName.toLowerCase();

        if (allowSelectAlias && currentScope.selectAliases.has(lower)) {
            return;
        }

        for (let s = scopeChain.length - 1; s >= 0; s--) {
            for (const source of scopeChain[s].aliasMap.values()) {
                if (source.kind === 'TABLE') {
                    if (isColumnAuthorized(source.tableName, colName)) {
                        return;
                    }
                } else if (source.columns === 'WILDCARD' || source.columns.has(lower)) {
                    return;
                }
            }
        }

        throw this._validationError(
            `Security Violation: Access to column "${colName}" is not allowed.`,
            'UNAUTHORIZED_COLUMN'
        );
    }

    _readMultipartIdentifier(tokens, startIdx) {
        const parts = [];
        let cursor = startIdx;

        while (cursor < tokens.length) {
            const partTok = tokens[cursor];
            if (!partTok || (partTok.type !== 'WORD' && partTok.type !== 'IDENT')) {
                throw this._validationError('Security Violation: Invalid identifier reference in SQL query.');
            }
            parts.push(partTok.value);
            cursor++;

            if (tokens[cursor]?.type === 'PUNCT' && tokens[cursor].value === '.') {
                cursor++;
                if (tokens[cursor]?.type === 'PUNCT' && tokens[cursor].value === '.') {
                    throw this._validationError(
                        'Security Violation: Cross-database or multi-part object references are not allowed.',
                        'CROSS_DATABASE'
                    );
                }
                continue;
            }
            break;
        }

        return { parts, nextIndex: cursor };
    }

    _resolveAllowedSource(parts, cteMap) {
        if (parts.length === 0 || parts.length > 2) {
            throw this._validationError(
                'Security Violation: Cross-database or multi-part object references are not allowed.',
                'CROSS_DATABASE'
            );
        }

        if (parts.length === 2) {
            const schemaName = parts[0].toLowerCase();
            const tableName = parts[1];

            if (schemaName === 'sys' || schemaName === 'information_schema') {
                throw this._validationError(
                    `Security Violation: System catalog access (${parts.join('.')}) is not allowed.`,
                    'SYSTEM_TABLE'
                );
            }

            if (schemaName !== 'dbo') {
                throw this._validationError(
                    `Security Violation: Schema "${parts[0]}" is not allowed.`,
                    'CROSS_DATABASE'
                );
            }

            if (!isTableEnabled(tableName)) {
                throw this._validationError(
                    `Security Violation: Access to table "${tableName}" is not allowed.`,
                    'UNAUTHORIZED_TABLE'
                );
            }

            const cfg = getTableConfig(tableName);
            return {
                kind: 'TABLE',
                tableName: cfg.name,
                cfg,
                allowSelectAll: canSelectAllColumns(tableName)
            };
        }

        const singleName = parts[0];
        const singleLower = singleName.toLowerCase();

        if (cteMap.has(singleLower)) {
            const cteCols = cteMap.get(singleLower);
            return {
                kind: 'CTE',
                columns: cteCols,
                allowSelectAll: cteCols === 'WILDCARD' || cteCols.size > 0
            };
        }

        if (isTableEnabled(singleName) || ALLOWED_TABLES_SET.has(singleLower)) {
            const cfg = getTableConfig(singleName);
            return {
                kind: 'TABLE',
                tableName: cfg.name,
                cfg,
                allowSelectAll: canSelectAllColumns(singleName)
            };
        }

        throw this._validationError(
            `Security Violation: Access to table "${singleName}" is not allowed.`,
            'UNAUTHORIZED_TABLE'
        );
    }
}

module.exports = new SQLValidator();
