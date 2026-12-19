# CHAT2SQL — Phase 2 Security & Functional Audit Report

> **Audit Scope & Constraints:** Strictly read-only security and functional audit performed after Phase 2 (Configurable Database Schema & Access Control). No existing source files, configuration files, `.env` secrets, tests, or SQL Server permissions were modified, no destructive SQL was executed, and no real WhatsApp messages were delivered to end users.

---

## 1. Executive Summary

The Chat2SQL Phase 2 implementation successfully enforces **table-level and column-level default-deny access control** across schema discovery (`SchemaService`), LLM prompt construction (`PromptService`), pre-LLM intent detection (`SQLIntentDetector`), and pre-execution SQL validation (`SQLValidator` + `SQLService`). Across **10 executed test suites**, all automated tests passed (`39/39` Phase 2 access control, `53/53` refusal messages, `58/58` SQL security, `18/18` grouped queries & charts, `13/13` live SQL validator, `7/7` result formatter, `7/7` webhook integration, plus `test-validator.js`, `test-schema-service.js`, and `test-sql-service.js`).

However, adversarial probing and manual code inspection identified **3 HIGH** and **4 MEDIUM** findings that should be addressed before production deployment:
1. **`SQLValidator` permits SQL Server environment/metadata leakage functions and `@@` variables** (`SELECT @@VERSION;`, `SELECT DB_NAME();`, `SELECT SUSER_SNAME();`, `SELECT CURRENT_USER;`, etc.).
2. **`SessionService` is unreferenced in the active WhatsApp flow**, leaving multi-turn conversation persistence and per-user session isolation disconnected (`NOT TESTED` in live orchestration).
3. **Database-layer permissions (`db_datareader` on `chat2sql_reader`) remain broader than the 12-table / column whitelist** (outside application code scope, verified earlier).
4. **Webhook lacks Meta `X-Hub-Signature-256` HMAC verification**, `POST /webhook` lacks empty-`entry` guards, and live Meta delivery to unapproved test numbers fails (`#131030`).

**Overall Readiness:** **CONDITIONAL PASS (Pre-Production)** — Strong table/column/DML/DDL protections with clean analytical compatibility, requiring targeted hardening on metadata function blocking, webhook signature verification, and SQL Server `GRANT SELECT` scoping before production launch.

---

## 2. Architecture Review

### Verified Pipeline
`WhatsApp Cloud API` → `POST /webhook` ([`webhook.routes.js`](file:///D:/Chat2SQL/src/routes/webhook.routes.js#L8)) → [`WebhookController.handleMessage`](file:///D:/Chat2SQL/src/controllers/webhook.controller.js#L39-L73) → [`Chat2SQLService.handleIncomingMessage`](file:///D:/Chat2SQL/src/services/chat2sql.service.js#L23-L138) → [`SQLIntentDetector.detectForbiddenIntent`](file:///D:/Chat2SQL/src/utils/sql-intent-detector.js#L42-L220) → [`TextToSQLService.processQuestion`](file:///D:/Chat2SQL/src/services/text-to-sql.service.js#L18-L100) → [`SchemaService.getSchema`](file:///D:/Chat2SQL/src/services/schema.service.js#L30-L154) + [`PromptService.buildSystemPrompt`](file:///D:/Chat2SQL/src/services/prompt.service.js#L45-L138) → [`LLMService.generateSQL`](file:///D:/Chat2SQL/src/services/llm.service.js#L23-L60) → [`SQLValidator.validate`](file:///D:/Chat2SQL/src/utils/sql-validator.js#L106-L158) → [`SQLService.executeQuery`](file:///D:/Chat2SQL/src/services/sql.service.js#L24-L42) → SQL Server → [`ResultFormatterService.formatResult`](file:///D:/Chat2SQL/src/services/result-formatter.service.js#L23-L76) / [`ChartService.generateChartPNG`](file:///D:/Chat2SQL/src/services/chart.service.js#L80-L210) → [`WhatsAppService`](file:///D:/Chat2SQL/src/services/whatsapp.service.js).

### Evidence Classification
- **Verified Implementation & Manual Inspection:** Direct read inspection of all `src/` files and adversarial Node.js probes against `SQLValidator`.
- **Automated Test Evidence:** Direct execution of all 10 test scripts in the repository.
- **Unverified External Dependencies:** Live WhatsApp message receipt on an approved recipient handset (`#131030`) and live Gemini SQL generation under current daily free-tier `429` quota limits.

---

## 3. Database Access Control Results

| Control | Status | Verification Basis | Details |
|---|---|---|---|
| Exactly 12 tables enabled | **PASS** | Manual inspection + `test-phase2-access-control.js` + `test-schema-service.js` | `SCHEMA_ACCESS_CONFIG` ([`database-schema.js`](file:///D:/Chat2SQL/src/config/database-schema.js#L6-L355)) enables 12 tables (`ALLOWED_TABLES.length === 12`). |
| Default-deny for unlisted tables | **PASS** | Manual inspection + `test-phase2-access-control.js` | `isTableEnabled()` and `SQLValidator._resolveAllowedSource()` reject any table not explicitly `enabled: true`. |
| `DimEmployee` and `DimAccount` disabled | **PASS** | Manual inspection + `test-phase2-access-control.js` | Both have `enabled: false`, `allowedColumns: []` ([`database-schema.js`](file:///D:/Chat2SQL/src/config/database-schema.js#L337-L354)). |
| Restricted columns excluded from metadata | **PASS** | Automated live DB test (`test-phase2-access-control.js`) | `SchemaService.getSchema(true)` filters `sys.columns` using `isColumnAuthorized()`, excluding PII/banking/binary/IP columns. |
| FKs exposed only when both tables & columns authorized | **PASS** | Automated live DB test (`test-phase2-access-control.js`) | `SchemaService.getSchema` filters `sys.foreign_keys` on both endpoints; `FactResellerSales.EmployeeKey -> DimEmployee.EmployeeKey` is omitted (`21` safe FKs returned). |
| LLM receives only authorized tables & columns | **PASS** | Automated test + manual inspection | `PromptService.buildSystemPrompt` reads strictly from `SchemaService.getSchema()` output. |
| Schema cache invalidation / freshness | **PASS** | Manual inspection (`schema.service.js:21-23`) | `SchemaService` caches only post-filtered metadata and provides `clearCache()` / `getSchema(true)`. Static config changes require process restart or `clearCache()`. |
| No alternate code path bypasses `SCHEMA_ACCESS_CONFIG` | **PASS** | Manual inspection (`Select-String` across `src/`) | `TextToSQLService` and `SQLService` both enforce `SQLValidator`; `src/database/connection.js` and `src/services/llm.service.backup.js` are unreferenced. |

### Table & Column Inventory

#### Enabled Tables (12) & Restricted Columns
1. `DimCustomer` (`17` allowed; restricted: `EmailAddress`, `Phone`, `AddressLine1`, `AddressLine2`, `BirthDate`, `YearlyIncome`, `Title`, `MiddleName`, `Suffix`, `NameStyle`)
2. `DimDate` (`17` allowed; restricted: `SpanishDayNameOfWeek`, `SpanishMonthName`)
3. `DimProduct` (`27` allowed; restricted: `LargePhoto`, `SpanishProductName`, `ChineseDescription`, `ArabicDescription`, `HebrewDescription`, `ThaiDescription`, `GermanDescription`, `JapaneseDescription`, `TurkishDescription`)
4. `DimProductSubcategory` (`5` allowed; restricted: `SpanishProductSubcategoryName`)
5. `DimProductCategory` (`4` allowed; restricted: `SpanishProductCategoryName`)
6. `DimSalesTerritory` (`5` allowed; restricted: `SalesTerritoryImage`)
7. `FactInternetSales` (`24` allowed; restricted: `CarrierTrackingNumber`, `CustomerPONumber`)
8. `DimGeography` (`8` allowed; restricted: `PostalCode`, `IpAddressLocator`, `SpanishCountryRegionName`)
9. `DimCurrency` (`3` allowed; `allowSelectAll: true`; restricted: none)
10. `DimPromotion` (`13` allowed; restricted: `SpanishPromotionName`, `SpanishPromotionType`, `SpanishPromotionCategory`)
11. `DimReseller` (`14` allowed; restricted: `Phone`, `AddressLine1`, `AddressLine2`, `BankName`, `MinPaymentType`, `MinPaymentAmount`)
12. `FactResellerSales` (`24` allowed; restricted: `EmployeeKey`, `CarrierTrackingNumber`, `CustomerPONumber`)

#### Disabled / Blocked Tables
- Configured disabled: `DimEmployee`, `DimAccount`.
- Other `Chat2SQL_Data` tables blocked by default-deny and `SQLIntentDetector`: `DimDepartmentGroup`, `DimOrganization`, `DimSalesReason`, `DimScenario`, `FactCallCenter`, `FactCurrencyRate`, `FactFinance`, `FactInternetSalesReason`, `FactProductInventory`, `FactSalesQuota`, `FactSurveyResponse`, `NewFactCurrencyRate`, `ProspectiveBuyer`, `DatabaseLog`, `AdventureWorksDWBuildVersion`, plus all SQL Server `sys.*` and `INFORMATION_SCHEMA.*` objects.

---

## 4. SQL Validator Security Results

| Control | Status | Verification Basis | Notes |
|---|---|---|---|
| SELECT on authorized tables | **PASS** | `test-phase2-access-control.js`, `test-sql-security.js` | All 12 tables and explicit authorized columns accepted and executed. |
| SELECT on unauthorized tables | **PASS** | `test-phase2-access-control.js`, `test-sql-security.js` | `DimEmployee`, `DimAccount`, `FactFinance` rejected (`UNAUTHORIZED_TABLE`). |
| Access to restricted columns | **PASS** | `test-phase2-access-control.js`, adversarial probes | Rejected in `SELECT`, `WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, `JOIN ON`, aggregates, and `PIVOT`. |
| `SELECT *` & `alias.*` on restricted tables | **PARTIAL** | `test-phase2-access-control.js`, adversarial probes | `SELECT *`, `c.*`, `SELECT Col, *`, and `dbo.DimCustomer.*` rejected; `SELECT (*)` bypassed validator check (though SQL Server rejects `(*)` as invalid syntax). |
| Alias-based column access | **PASS** | `test-phase2-access-control.js`, adversarial probes | Qualified aliases (`c.YearlyIncome`), shadowed `SELECT` aliases (`SELECT FirstName AS EmailAddress`), and unaliased table names when aliased behave safely. |
| `JOIN` operations | **PASS** | `test-phase2-access-control.js`, `test-sql-validator.js` | `INNER`/`LEFT`/`RIGHT` joins and `ON` clauses validated. |
| Subqueries (`FROM`, `WHERE`, `ORDER BY`) | **PASS** | `test-phase2-access-control.js`, adversarial probes | Derived tables, `IN`, `EXISTS`, `ORDER BY (SELECT ...)`, and correlated subqueries validated recursively. |
| CTE queries (`WITH ... SELECT`) | **PARTIAL** | `test-phase2-access-control.js`, adversarial probes | Standard CTEs and `SELECT * FROM SafeCTE` work; CTE column-list renaming (`WITH C (Col1) AS (...)`) is falsely rejected. |
| `UNION`, `INTERSECT`, `EXCEPT` | **PASS** | `test-sql-security.js`, adversarial probes | All branches checked for `SELECT` start, allowed tables, and allowed columns. |
| `WHERE`, `GROUP BY`, `HAVING`, `ORDER BY` | **PARTIAL** | `test-phase2-access-control.js`, adversarial probes | Works with `FROM`; scalar queries with no `FROM` + `ORDER BY` (e.g., `SELECT (SELECT ...) AS Name ORDER BY 1`) trigger a false rejection. |
| Nested comments & escaped strings | **PASS** | `test-sql-security.js`, adversarial probes | Nested `/* /* ... */ */`, `SEL/*x*/ECT`, unclosed comments, `'/*'; DELETE ...`, and `N'...'` handled by state-machine lexer. |
| Multiple SQL statements | **PASS** | `test-sql-security.js`, `test-sql-refusal-messages.js` | Semicolons outside trailing position rejected (`MULTIPLE_STATEMENTS`). |
| Dynamic SQL | **PASS** | `test-sql-security.js`, adversarial probes | `EXEC(...)`, `EXECUTE(...)`, `sp_executesql`, `EXEC(0x...)`, `DECLARE`/`SET` rejected (`DYNAMIC_SQL`). |
| DML and DDL operations | **PASS** | `test-sql-security.js`, `test-sql-validator.js` | `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `DROP`, `ALTER`, `TRUNCATE`, `CREATE`, `SELECT ... INTO` blocked. |
| Stored procedures & dangerous commands | **PASS** | `test-sql-security.js`, `test-sql-refusal-messages.js` | `xp_*`, `sp_*`, `DBCC`, `BACKUP`, `RESTORE`, `GRANT`, `REVOKE`, `DENY`, `WAITFOR`, `OPENROWSET` blocked. |
| SQL Server metadata functions & `@@` vars | **FAIL** | Adversarial probes (read-only) | `@@VERSION`, `@@SERVERNAME`, `DB_NAME()`, `SUSER_SNAME()`, `USER_NAME()`, `HOST_NAME()`, `ORIGINAL_LOGIN()`, `SCHEMA_NAME()`, `CURRENT_USER` are **allowed** by `SQLValidator`. |
| `APPLY`, `PIVOT`, `UNPIVOT` | **PARTIAL** | Adversarial probes | `PIVOT` blocks restricted columns (`EmailAddress` rejected); `CROSS APPLY` correlating outer table alias (`c.CustomerKey`) and `UNPIVOT` output columns are falsely rejected. |
| Cross-database & system tables | **PASS** | `test-sql-security.js`, adversarial probes | `sys.*`, `INFORMATION_SCHEMA.*`, `fn_my_permissions`, `master..*`, 3-part names, and non-`dbo` schemas rejected. |

---

## 5. SQL Execution Security Results

| Control | Status | Verification Basis | Details |
|---|---|---|---|
| Query validated immediately before execution | **PASS** | Manual inspection (`sql.service.js:42`) + `test-sql-security.js` | `SQLService._executeInternal` runs `sqlValidator.validate(query)` before `sqlServer.connectDB()`. |
| Write operations blocked | **PASS** | `test-sql-security.js`, `test-sql-validator.js` | Enforced by `SQLValidator` before DB connection. |
| Query execution timeout enforced | **PASS** | Manual inspection (`sql.service.js:75-90`) + `test-sql-security.js` | Default `15000ms` (`DB_QUERY_TIMEOUT_MS`), calls `request.cancel()` and throws sanitized `'Database query timed out.'`. |
| Maximum returned rows limited | **PASS** | Manual inspection (`sql.service.js:94-98`) + `test-sql-security.js` | Default `1000` (`DB_MAX_ROWS`), truncates excess rows and logs warning. |
| DB errors sanitized (no credentials/internals) | **PASS** | Manual inspection (`sql.service.js:103-113`) + `test-sql-security.js` | Raw driver errors are suppressed; callers receive only `'Database query timed out.'` or `'Database query execution failed.'`. |
| Credentials loaded from env vars | **PASS** | Manual inspection (`sqlserver.js:4-8`) | `DB_SERVER`, `DB_PORT`, `DB_DATABASE`, `DB_USER`, `DB_PASSWORD` read from `process.env`. |
| No unsafe default SQL login / rejects missing `DB_USER` | **PASS** | Manual inspection (`sqlserver.js:7, 28-30`) | `user: process.env.DB_USER || ''`; `connectDB()` throws `'Insecure or missing DB_USER configuration.'` if empty or `'sa'`. |
| Connection pool handled properly | **PASS** | Manual inspection (`sqlserver.js:26-60`) | Reuses healthy `pool.connected`, closes dead pool before reconnecting, exposes `closeDB()`. |
| No alternate execution path bypasses validator | **PASS** | Manual inspection (`Select-String` on `.query(`) | Only `SchemaService.getSchema()` (parameterized `ALLOWED_TABLES` catalog lookup) and `test-db.js` call `pool.request().query()` directly. |

---

## 6. WhatsApp Integration Results

| Control | Status | Verification Basis | Details |
|---|---|---|---|
| Webhook GET verification | **PASS** | `test-whatsapp-webhook-integration.js` (TEST 2) | Verifies `hub.mode === 'subscribe'` and `hub.verify_token`, returning `hub.challenge`. |
| Webhook signature (`X-Hub-Signature-256`) | **FAIL** | Manual inspection (`webhook.controller.js:39-73`) | `POST /webhook` does not verify Meta's `X-Hub-Signature-256` HMAC header. |
| Incoming message processing & invalid payload guards | **PARTIAL** | `test-whatsapp-webhook-integration.js` + manual inspection | Returns `404` if `body.object !== 'whatsapp_business_account'`, but `body.entry[0].changes[0]` lacks empty-array guards if `entry: []` is sent. |
| Duplicate message prevention | **PASS** | `test-whatsapp-webhook-integration.js` (TEST 6) + `test-grouped-queries-and-charts.js` | `Chat2SQLService.processedMessages` Set caches up to `1000` message IDs before async processing. |
| Unsupported (non-text) message handling | **PASS** | `test-whatsapp-webhook-integration.js` (TEST 5) | Replies with French guidance text and returns cleanly. |
| Refusal messages sent cleanly | **PASS** | `test-sql-refusal-messages.js`, `test-phase2-access-control.js` | Exact French refusal messages from `SQL_REFUSAL_MESSAGES` sent via `whatsappService.sendTextMessage`. |
| Meta API error handling & logging | **PASS** | `test-whatsapp-webhook-integration.js`, `test-grouped-queries-and-charts.js` | Failed Meta API calls return `{ success: false, error }` and log `❌ [WhatsApp] Text/Image delivery result: failed`. |
| Live Meta Cloud API test recipient delivery | **FAIL** | `test-whatsapp-webhook-integration.js` | Meta rejected test number `33612345678` with `(#131030) Recipient phone number not in allowed list`. |
| No duplicate user responses | **PASS** | Manual inspection (`chat2sql.service.js:99-124`) | Chart errors are isolated in an inner `try/catch` and do not re-trigger the outer error fallback text message. |

---

## 7. LLM and Prompt Security Results

| Control | Status | Verification Basis | Details |
|---|---|---|---|
| LLM receives authorized schema only | **PASS** | `test-phase2-access-control.js`, manual inspection | `PromptService` formats only `SchemaService` filtered tables/columns. |
| Prompt injection resistance | **PARTIAL** | Manual inspection + `test-sql-refusal-messages.js` | System prompt forbids `SELECT *`, DML/DDL, and disabled tables; `SQLValidator` enforces rules even if LLM is tricked, except metadata functions (`DB_NAME()`, `@@VERSION`) are not blocked. |
| Pre-LLM natural-language refusal (FR & EN) | **PASS** | `test-sql-refusal-messages.js` (53/53) | Covers all 18 categories in French and English prior to LLM/DB calls. |
| Analytical past-participle false-positive guard | **PASS** | `test-sql-refusal-messages.js` | `"Show me the number of deleted customers."`, `"What was the revenue from modified products?"`, `"Montre-moi le nombre de clients supprimés."` pass cleanly. |
| Live Gemini SQL generation under load | **PARTIAL** | `test-whatsapp-webhook-integration.js` | Live Gemini (`gemini-3.6-flash`) returned HTTP `429` (daily free-tier limit 20 exceeded) and triggered `LLMService` local fallback cleanly. |

---

## 8. Result Formatting and Chart Results

| Control | Status | Verification Basis | Details |
|---|---|---|---|
| Empty, large (>20 rows), numeric, date, NULL formatting | **PASS** | `test-result-formatter.service.js` (7/7) | Truncates at `maxRows=20` and `maxMessageLength=4000`, preserves IDs/years, formats decimals/NULLs/`N/A`. |
| Dynamic chart dimension/measure detection & PNG output | **PASS** | `test-grouped-queries-and-charts.js` (18/18), `test-whatsapp-webhook-integration.js` | Generates QuickChart PNGs (`chart-1797640416132.png` created in `src/logs/`), rejects 1-row scalars, supports arbitrary dimensions. |
| Invalid chart data handling | **PASS** | Manual inspection (`chart.service.js:96-111`) | Validates non-empty title, >= 2 labels, finite numbers, and supported chart types. |
| WhatsApp media delivery | **PARTIAL** | `test-grouped-queries-and-charts.js` (mocked) vs `test-whatsapp-webhook-integration.js` (live) | Mocked media upload + send passes (`PASS`); live Meta send fails due to test recipient `#131030`. |

---

## 9. Conversation Context and Logging Results

| Control | Status | Verification Basis | Details |
|---|---|---|---|
| Session isolation, persistence, expiration | **NOT TESTED** (Disconnected) | Manual inspection (`Select-String`) | `SessionService` (`src/services/session.service.js`) is implemented but **never imported or used** in `Chat2SQLService` or `TextToSQLService`. |
| Concurrent message handling | **PASS** | `test-whatsapp-webhook-integration.js` | Stateless async processing with synchronous `processedMessages` tracking prevents duplicate processing. |
| No API keys, passwords, or tokens in logs | **PASS** | Manual inspection across `src/` & test outputs | `DB_PASSWORD`, `ACCESS_TOKEN`, `GEMINI_API_KEY`, `OPENAI_API_KEY` are never logged. |
| Personal data / HTTP body logging | **PARTIAL** | Manual inspection (`logger.middleware.js:13-18`, `chat2sql.service.js:49`) | `logger.middleware.js` logs raw `req.body` (including WhatsApp sender numbers and message text) to stdout. |

---

## 10. Automated Test Results

All 10 test suites were executed directly in this audit without modifying any files:

| Test Suite | Command | Passed | Failed | SQL Server Involved | Meta API Involved | Notes |
|---|---|---|---|---|---|---|
| Refusal messages & intent | `node test-sql-refusal-messages.js` | **53** | **0** | No (mocked) | No (mocked) | All 18 categories + FR/EN + false-positive guards |
| SQL security & execution | `node test-sql-security.js` | **58** | **0** | No (mocked pool) | No (mocked) | Injection, comments, timeouts, `maxRows`, sanitization |
| Grouped queries & charts | `node test-grouped-queries-and-charts.js` | **18** | **0** | No (mocked DB) | No (mocked) | Mocked QuickChart & WhatsApp delivery |
| Basic validator | `node test-validator.js` | **5** | **0** | No | No | Offline regex/lexer baseline |
| Result formatter | `node test-result-formatter.service.js` | **7** | **0** | No | No | Offline formatting edge cases |
| Phase 2 access control | `node test-phase2-access-control.js` | **39** | **0** | **Yes** (live `Chat2SQL_Data`) | No (mocked WA) | Live schema filtering + 8 live SQL queries + 26 rejections |
| SQL validator + live DB | `node test-sql-validator.js` | **13** | **0** | **Yes** (live `Chat2SQL_Data`) | No | 4 valid queries executed, 9 dangerous rejected |
| Schema service | `node test-schema-service.js` | **2 checks** | **0** | **Yes** (live `Chat2SQL_Data`) | No | Verified 12 enabled tables, 21 FKs |
| SQL service | `node test-sql-service.js` | **1** | **0** | **Yes** (live `Chat2SQL_Data`) | No | Returned 5 `DimCustomer` rows (`EnglishOccupation`) |
| Webhook integration | `node test-whatsapp-webhook-integration.js` | **7** | **0** | **Yes** (live `Chat2SQL_Data`) | **Yes** (live Meta API) | Express + QuickChart succeeded; Meta returned `#131030` for unapproved recipient `33612345678` and Gemini returned `429` (falling back cleanly) |

*(Note: `src/utils/testRunner.js` was NOT executed because manual inspection confirmed lines 43–53 and 112 contain obsolete broken calls `sqlService.validateQuery` and 1-arg `llmService.generateSQL`.)*

---

## 11. Security Findings by Severity

### HIGH-01 — SQL Server Metadata Functions and `@@` Variables Allowed by `SQLValidator`
- **Affected:** [`src/utils/sql-validator.js`](file:///D:/Chat2SQL/src/utils/sql-validator.js#L76-L86), `_validateExpressionTokens` ([lines 747–801](file:///D:/Chat2SQL/src/utils/sql-validator.js#L747-L801))
- **Description:** `SQLValidator` skips `@`-prefixed tokens (allowing `@@VERSION`, `@@SERVERNAME`, `@@SPID`), skips any `WORD` followed by `(` (allowing `DB_NAME()`, `SUSER_SNAME()`, `USER_NAME()`, `HOST_NAME()`, `ORIGINAL_LOGIN()`, `SCHEMA_NAME()`), and whitelists `CURRENT_USER`.
- **Technical Impact:** A prompt-injected or crafted `SELECT` query can enumerate SQL Server version, hostname, database name, and login identity.
- **Reproduction:** `sqlValidator.validate('SELECT @@VERSION, DB_NAME(), SUSER_SNAME();')` returns `true`.
- **Remediation:** Reject `@@`-prefixed system variables and replace open function-call skipping with an explicit allowlist of safe aggregate/scalar functions (`COUNT`, `SUM`, `AVG`, `MIN`, `MAX`, `COALESCE`, `ISNULL`, `NULLIF`, `CAST`, `CONVERT`, `ROUND`, `ABS`, `LOWER`, `UPPER`, `LEN`, `LEFT`, `RIGHT`, `SUBSTRING`, `TRIM`, `YEAR`, `MONTH`, `DAY`, `DATEPART`, `DATENAME`, `DATEADD`, `DATEDIFF`, `GETDATE`).

### HIGH-02 — `SessionService` Unwired From Active WhatsApp Pipeline
- **Affected:** [`src/services/session.service.js`](file:///D:/Chat2SQL/src/services/session.service.js), [`src/services/chat2sql.service.js`](file:///D:/Chat2SQL/src/services/chat2sql.service.js)
- **Description:** `SessionService` is implemented but not imported or called by `Chat2SQLService` or `TextToSQLService`.
- **Technical Impact:** Multi-turn context persistence and expiration are inactive; follow-up queries lack conversational memory.
- **Remediation:** Integrate `SessionService` into `Chat2SQLService` keyed by `senderNumber` (ensuring per-user isolation and no cross-user SQL/result reuse) or remove dead session code.

### HIGH-03 — SQL Server Account `db_datareader` Scope Exceeds Application Whitelist
- **Affected:** Database layer (`Chat2SQL_Data` login permissions; outside repository code)
- **Description:** While application-layer `SCHEMA_ACCESS_CONFIG` restricts queries to 12 tables and approved columns, the database account relies on `db_datareader` across all tables.
- **Technical Impact:** If an application-layer parser bypass occurred, SQL Server would permit `SELECT` against `DimEmployee`, `DimAccount`, `FactFinance`, and PII columns.
- **Remediation:** Scope SQL Server permissions with explicit table-level and column-level `GRANT SELECT` / `DENY` for the 12 enabled tables only.

### MEDIUM-01 — Missing Meta Webhook Signature Verification & Empty-Entry Guard
- **Affected:** [`src/controllers/webhook.controller.js`](file:///D:/Chat2SQL/src/controllers/webhook.controller.js#L39-L73) (`handleMessage`)
- **Description:** `POST /webhook` does not validate Meta's `X-Hub-Signature-256` header, and `body.entry[0].changes[0]` throws `TypeError` if `entry` is `[]`.
- **Technical Impact:** Unauthenticated callers can inject forged WhatsApp webhook payloads or trigger `500` errors.
- **Remediation:** Verify `X-Hub-Signature-256` with `crypto.timingSafeEqual` against the Meta App Secret and use optional chaining (`body.entry?.[0]?.changes?.[0]?.value?.messages?.[0]`).

### MEDIUM-02 — `SQLValidator` Edge-Case Rejections (`CROSS APPLY`, `UNPIVOT`, CTE Column Lists) and `SELECT (*)` Parsing Gap
- **Affected:** [`src/utils/sql-validator.js`](file:///D:/Chat2SQL/src/utils/sql-validator.js#L502-L633)
- **Description:** Probes showed `CROSS APPLY` correlating an outer table alias, `UNPIVOT`, CTE column renaming (`WITH C (Col1) AS (...)`), and scalar `ORDER BY` without `FROM` are falsely rejected; `SELECT (*) FROM DimCustomer;` passes `SQLValidator` (though SQL Server rejects `(*)` syntax).
- **Technical Impact:** Limits advanced T-SQL expressiveness and confirms custom-lexer boundary constraints.
- **Remediation:** Inherit outer `FROM` alias scope inside `APPLY`, track CTE column lists, unwrap parentheses in wildcard checks, or migrate to a full T-SQL AST parser (`node-sql-parser`).

### MEDIUM-03 — Gemini `429` Quota Exhaustion Limits Ad-Hoc Queries to Local Fallback
- **Affected:** [`src/services/llm.service.js`](file:///D:/Chat2SQL/src/services/llm.service.js#L75-L124)
- **Description:** Live integration runs hit Gemini `429` daily free-tier limits (`20` requests/day on `gemini-3.6-flash`), falling back to `_generateFallbackSQL` which only covers predefined patterns.
- **Technical Impact:** Ad-hoc queries on `DimGeography`, `DimReseller`, `FactResellerSales`, or `DimPromotion` fail with `"cannot be answered"` when Gemini is unavailable.
- **Remediation:** Configure a paid/higher-quota Gemini tier or secondary OpenAI key and expand fallback patterns for the 5 newly enabled tables if offline resilience is required.

### MEDIUM-04 — Live Meta WhatsApp Test Recipient Error (`#131030`) & Raw Body Logging
- **Affected:** [`src/middleware/logger.middleware.js`](file:///D:/Chat2SQL/src/middleware/logger.middleware.js#L13-L18), [`src/middleware/error.middleware.js`](file:///D:/Chat2SQL/src/middleware/error.middleware.js#L4-L8), Meta test recipient config
- **Description:** Live Meta sends to `33612345678` fail with `#131030`; `logger.middleware.js` logs raw incoming phone numbers and questions; `error.middleware.js` returns `err.stack` when `NODE_ENV === 'development'`.
- **Remediation:** Whitelist test numbers in Meta Developer Portal, redact phone numbers/bodies in `logger.middleware.js`, and run production with `NODE_ENV=production`.

### LOW-01 — Obsolete / Unmounted Files (`src/utils/testRunner.js`, `auth.middleware.js`, `connection.js`, `llm.service.backup.js`)
- **Affected:** [`src/utils/testRunner.js`](file:///D:/Chat2SQL/src/utils/testRunner.js#L43-L112), [`src/middleware/auth.middleware.js`](file:///D:/Chat2SQL/src/middleware/auth.middleware.js#L9)
- **Description:** `testRunner.js` fails if run (`sqlService.validateQuery` missing); unmounted `auth.middleware.js` contains `'dev-secret-key'` fallback.
- **Remediation:** Remove or fix obsolete files before production cleanup.

---

## 12. Remaining Risks

1. Natural-language paraphrases for restricted PII (e.g., `"give me customer emails"`) are not blocked pre-LLM by `SQLIntentDetector` and rely on `SchemaService`/`PromptService` + `SQLValidator` (`UNAUTHORIZED_COLUMN`) to stop execution.
2. Live Meta WhatsApp media + text delivery to real users remains unverified until tested against an approved recipient number with an active Meta token.
3. Custom T-SQL tokenization cannot match full Microsoft T-SQL grammar completeness for exotic syntax (`PIVOT`/`UNPIVOT`/`APPLY`).

---

## 13. Recommended Next Steps

1. **Immediate (Security):** Block `@@` system variables and restrict `SQLValidator` function calls to an explicit allowlist of safe scalar/aggregate functions (**HIGH-01**).
2. **Immediate (Webhook):** Add Meta `X-Hub-Signature-256` verification and safe optional chaining in `WebhookController.handleMessage` (**MEDIUM-01**).
3. **Database Hardening:** Replace `db_datareader` on `chat2sql_reader` with explicit `GRANT SELECT` on the 12 enabled tables and authorized columns (**HIGH-03**).
4. **Operations & QA:** Verify live WhatsApp delivery with an approved test handset and active Gemini/OpenAI quota, redact phone numbers in `logger.middleware.js`, and decide whether to wire or remove `SessionService`.

---

## 14. Final Assessment

Chat2SQL's Phase 2 access-control architecture provides **strong, verified protection** for table-level whitelisting, PII/sensitive column exclusion, `SELECT *` restriction, read-only query enforcement, timeout/row-limit bounding, and French refusal messaging—with all **10 automated test suites passing (`0` failures)**. Resolving the metadata function allowlist gap (`HIGH-01`), adding Meta webhook signature validation (`MEDIUM-01`), scoping SQL Server `GRANT SELECT` permissions (`HIGH-03`), and verifying live Meta/Gemini credentials will bring the system to full production security readiness.

