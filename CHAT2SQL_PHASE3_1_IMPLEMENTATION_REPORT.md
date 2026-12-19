# Chat2SQL — Phase 3.1 Implementation Report: SQL Validator Security Hardening

## 1. Vulnerability Explanation (HIGH-01)

In the Phase 2 audit (`CHAT2SQL_PHASE2_FINAL_AUDIT.md`), `SQLValidator` (`src/utils/sql-validator.js`) exhibited three expression-level metadata leakage gaps:

1. **`@@` System Variables Bypassed Validation:** `_validateExpressionTokens` skipped any `@`-prefixed token (`if (tok.value.startsWith('@'))`), allowing SQL Server global system variables (`@@VERSION`, `@@SERVERNAME`, `@@SPID`, `@@ROWCOUNT`, `@@MICROSOFTVERSION`) to pass validation.
2. **Unrestricted Function Calls:** Any `WORD` followed by `(` (not matching `FORBIDDEN_PROCEDURES`, `XP_*`, or `SP_*`) was unconditionally skipped in `_validateExpressionTokens`, allowing SQL Server environment/metadata functions (`DB_NAME()`, `SUSER_SNAME()`, `USER_NAME()`, `HOST_NAME()`, `ORIGINAL_LOGIN()`, `SCHEMA_NAME()`, `SERVERPROPERTY(...)`, `APP_NAME()`) and arbitrary unknown functions.
3. **Niladic Identity Keywords:** `CURRENT_USER` was listed in `SQL_EXPRESSION_KEYWORDS`, allowing `SELECT CURRENT_USER;` to expose the active SQL database user.

---

## 2. Files Created and Modified

- **Modified:** [sql-validator.js](file:///D:/Chat2SQL/src/utils/sql-validator.js)
  - Added `ALLOWED_FUNCTIONS` explicit allowlist (aggregates, null handling, numeric, string, date, and type conversion).
  - Added `SQL_PAREN_KEYWORDS` so SQL operators preceding `(` (`IN`, `EXISTS`, `NOT`, `AND`, `OR`, `WHEN`, `THEN`, `ELSE`, `CASE`, `OVER`, `ANY`, `SOME`, `ALL`, `TOP`, etc.) continue working normally.
  - Added `FORBIDDEN_SYSTEM_IDENTIFIERS` (`CURRENT_USER`, `SYSTEM_USER`, `SESSION_USER`) and removed `CURRENT_USER`, `LEFT`, and `RIGHT` from `SQL_EXPRESSION_KEYWORDS` (`LEFT` and `RIGHT` are now validated via `ALLOWED_FUNCTIONS` in expressions while remaining in `CLAUSE_BOUNDARY_KEYWORDS` for joins).
  - Updated `_checkForbiddenTokens` to reject all `@@`-prefixed system variables and `FORBIDDEN_SYSTEM_IDENTIFIERS` with category `SYSTEM_TABLE`.
  - Updated `_validateExpressionTokens` to enforce `ALLOWED_FUNCTIONS` (default-deny for unquoted/unknown functions) and recursively validate all nested function arguments, subqueries, and expressions.
  - Tightened single-`@` parameter handling to exclude `@@`.
- **Modified:** [sql-intent-detector.js](file:///D:/Chat2SQL/src/utils/sql-intent-detector.js)
  - Extended pre-LLM `SYSTEM_TABLE` intent detection to catch `@@`-prefixed system variables, metadata function calls (`db_name(`, `suser_sname(`, `user_name(`, `host_name(`, `original_login(`, `schema_name(`, `serverproperty(`, `app_name(`), and `CURRENT_USER` / `SYSTEM_USER` / `SESSION_USER`.
- **Created:** [test-phase3-1-validator-hardening.js](file:///D:/Chat2SQL/test-phase3-1-validator-hardening.js)
  - Regression test suite covering system variables, metadata functions, mixed expressions, nested function calls, comment/whitespace bypass attempts, aliases, subqueries, CTEs, valid aggregate/date/string/null/conversion functions, existing analytical queries, and exact `SYSTEM_TABLE` refusal messages.
- **Created:** [CHAT2SQL_PHASE3_1_IMPLEMENTATION_REPORT.md](file:///D:/Chat2SQL/CHAT2SQL_PHASE3_1_IMPLEMENTATION_REPORT.md)

---

## 3. Security Changes Summary

| Protection | Mechanism | Mapped Refusal Category |
|---|---|---|
| `@@` System Variables (`@@VERSION`, `@@SERVERNAME`, `@@SPID`, `@@ROWCOUNT`, etc.) | Rejected in `_checkForbiddenTokens` before any query execution; `[@@VERSION]` rejected as unauthorized column | `SYSTEM_TABLE` (unquoted) / `UNAUTHORIZED_COLUMN` (bracketed) |
| Niladic System Identity Keywords (`CURRENT_USER`, `SYSTEM_USER`, `SESSION_USER`) | Rejected in `_checkForbiddenTokens` via `FORBIDDEN_SYSTEM_IDENTIFIERS` | `SYSTEM_TABLE` |
| SQL Function Calls | Default-deny `ALLOWED_FUNCTIONS` allowlist (`COUNT`, `COUNT_BIG`, `SUM`, `AVG`, `MIN`, `MAX`, `COALESCE`, `ISNULL`, `NULLIF`, `ROUND`, `ABS`, `CEILING`, `FLOOR`, `LOWER`, `UPPER`, `LEN`, `LEFT`, `RIGHT`, `SUBSTRING`, `TRIM`, `LTRIM`, `RTRIM`, `CONCAT`, `REPLACE`, `YEAR`, `MONTH`, `DAY`, `DATEPART`, `DATENAME`, `DATEADD`, `DATEDIFF`, `GETDATE`, `GETUTCDATE`, `EOMONTH`, `CAST`, `TRY_CAST`, `CONVERT`, `TRY_CONVERT`) with recursive argument validation | `SYSTEM_TABLE` |
| Pre-LLM Intent Guard | Blocks direct `@@...` and metadata function prompts before calling LLM | `SYSTEM_TABLE` |

---

## 4. Before / After Examples

| Query | Before Phase 3.1 | After Phase 3.1 |
|---|---|---|
| `SELECT @@VERSION;` | **ALLOWED** | **REJECTED** (`SYSTEM_TABLE`: `SQL Server system variable (@@VERSION) is not allowed.`) |
| `SELECT DB_NAME(), SUSER_SNAME();` | **ALLOWED** | **REJECTED** (`SYSTEM_TABLE`: `SQL function "DB_NAME" is not allowed.`) |
| `SELECT UPPER(COALESCE(HOST_NAME(), FirstName)) FROM DimCustomer;` | **ALLOWED** | **REJECTED** (`SYSTEM_TABLE`: `SQL function "HOST_NAME" is not allowed.`) |
| `SELECT CURRENT_USER;` | **ALLOWED** | **REJECTED** (`SYSTEM_TABLE`: `SQL Server system identifier (CURRENT_USER) is not allowed.`) |
| `SELECT /* c */ @@SERVERNAME AS s;` | **ALLOWED** | **REJECTED** (`SYSTEM_TABLE`: `SQL Server system variable (@@SERVERNAME) is not allowed.`) |
| `SELECT YEAR(OrderDate) AS Yr, ROUND(SUM(SalesAmount), 2) AS Total FROM FactInternetSales GROUP BY YEAR(OrderDate);` | **ALLOWED** | **ALLOWED** (preserved) |

---

## 5. Tests Executed and Exact Results

All tests were executed after the final edit:

| Test Suite | Command | Passed | Failed |
|---|---|---|---|
| Phase 3.1 Validator Hardening | `node test-phase3-1-validator-hardening.js` | **64** | **0** |
| SQL Security & Execution | `node test-sql-security.js` | **58** | **0** |
| Refusal Messages & Intent | `node test-sql-refusal-messages.js` | **53** | **0** |
| Phase 2 Access Control (live DB) | `node test-phase2-access-control.js` | **39** | **0** |
| SQL Validator & Security (live DB) | `node test-sql-validator.js` | **13** | **0** |

---

## 6. Remaining Limitations

1. **Custom T-SQL parser scope:** As noted in `CHAT2SQL_PHASE2_FINAL_AUDIT.md`, `SQLValidator` uses a custom T-SQL lexer and scope analyzer rather than a full T-SQL compiler AST (`MEDIUM-02` items such as `CROSS APPLY` outer alias correlation, `UNPIVOT`, CTE column-list renaming, and `SELECT (*)` syntax handling remain unchanged as they were outside Phase 3.1 scope).
2. **Function allowlist maintenance:** Legitimate analytical functions not yet listed in `ALLOWED_FUNCTIONS` (e.g., `STDEV`, `VAR`, `STRING_AGG`, `ROW_NUMBER`) are blocked by default until explicitly added.
3. **Database permissions & webhook HMAC:** SQL Server `db_datareader` scoping (`HIGH-03`) and Meta `X-Hub-Signature-256` verification (`MEDIUM-01`) remain separate work items.
