# Chat2SQL — Phase 3.5 Implementation Report: SQL Server Least-Privilege Hardening

**Date:** 2026-12-19  
**Project:** `D:\Chat2SQL`  
**Status:** **SCRIPTS PREPARED — PENDING MANUAL EXECUTION IN SSMS**  
*(SQL Server database permissions have **NOT** been modified automatically; hardening is complete only after the DBA/user executes the prepared scripts and verifies effective permissions in SSMS.)*

---

## 1. Current Permission Findings

Inspected `src/database/sqlserver.js`, `src/config/database-schema.js`, `src/services/schema.service.js`, and non-secret connection parameters, and ran a read-only `SELECT` permission check against SQL Server:

- **Server / Port:** `localhost` / `49216`
- **Database:** `Chat2SQL_Data`
- **Application Login / DB User:** `chat2sql_reader` (`OriginalLogin = chat2sql_reader`, `DbUser = chat2sql_reader`)
- **Default Schema of Whitelisted Objects:** `dbo`
- **Observed Baseline Role Memberships (`chat2sql_reader`):**
  - `IS_ROLEMEMBER('db_datareader')` = **`1`** *(Overly broad: grants `SELECT` on every user table in `Chat2SQL_Data`)*
  - `IS_ROLEMEMBER('db_datawriter')` = `0`
  - `IS_ROLEMEMBER('db_owner')` = `0`
  - `IS_SRVROLEMEMBER('sysadmin')` = `0`
- **Confirmed Over-Privilege Example:** Querying `fn_my_permissions('dbo.DimEmployee', 'OBJECT')` as `chat2sql_reader` currently returns `SELECT`, demonstrating that disabled tables (`DimEmployee`, `DimAccount`) are presently readable at the SQL Server engine layer via `db_datareader` even though `SQLValidator` and `database-schema.js` block them in Node.js.

---

## 2. SQL Scripts Created

| File | Executed Automatically? | Purpose |
|---|---|---|
| `database/security/phase3_5_least_privilege.sql` | **NO** | Idempotent T-SQL hardening script to drop `chat2sql_reader` from `db_datareader`, preserve `CONNECT`, grant `SELECT` strictly on the 12 authorized `dbo` tables, and inspect resulting permissions. |
| `database/security/verify_phase3_5_permissions.sql` | **NO** | Two-part verification script distinguishing safe metadata/role catalog checks (Part 1) from actual execution tests under `chat2sql_reader` context (Part 2: 12 allowed `SELECT`s, denied `DimEmployee`/`DimAccount` `SELECT`s, and denied `INSERT`/`UPDATE`/`DELETE`). |
| `CHAT2SQL_PHASE3_5_IMPLEMENTATION_REPORT.md` | N/A | This implementation report. |

---

## 3. Exact Changes Proposed in `phase3_5_least_privilege.sql`

When executed manually by an authorized database administrator in SSMS against `[Chat2SQL_Data]`:

1. **Validate Target Principal:** Confirms `[chat2sql_reader]` exists in `sys.database_principals` before making changes (wrapped in `BEGIN TRANSACTION` / `TRY ... CATCH` for atomicity).
2. **Preserve Database Access:** Ensures `GRANT CONNECT TO [chat2sql_reader];`.
3. **Remove Over-Privileged Role Membership:** Checks `IF IS_ROLEMEMBER(N'db_datareader', N'chat2sql_reader') = 1` and executes `ALTER ROLE [db_datareader] DROP MEMBER [chat2sql_reader];`.
4. **Grant Least-Privilege Object `SELECT` Only on the 12 Whitelisted `dbo` Tables:**
   1. `[dbo].[DimCustomer]`
   2. `[dbo].[DimDate]`
   3. `[dbo].[DimProduct]`
   4. `[dbo].[DimProductSubcategory]`
   5. `[dbo].[DimProductCategory]`
   6. `[dbo].[DimSalesTerritory]`
   7. `[dbo].[FactInternetSales]`
   8. `[dbo].[DimGeography]`
   9. `[dbo].[DimCurrency]`
   10. `[dbo].[DimPromotion]`
   11. `[dbo].[DimReseller]`
   12. `[dbo].[FactResellerSales]`
5. **No Other Grants or Role Changes:** Grants zero `INSERT`, `UPDATE`, `DELETE`, `EXECUTE`, `ALTER`, `CONTROL`, or administrative role memberships, and leaves all other users and roles untouched.
6. **Application Compatibility Preserved:** `SchemaService.getSchema()` queries `sys.tables`, `sys.columns`, `sys.types`, `sys.indexes`, `sys.index_columns`, `sys.foreign_keys`, and `sys.foreign_key_columns` filtered to those 12 tables. Because SQL Server grants metadata visibility (`VIEW DEFINITION` equivalence in catalog views) for tables on which the caller holds object-level `SELECT`, `SchemaService` will continue retrieving metadata for the 12 authorized tables while remaining blind to unauthorized tables (`DimEmployee`, `DimAccount`). All column-level restrictions remain enforced by `src/config/database-schema.js` and `src/utils/sql-validator.js`.

---

## 4. Verification Instructions for SSMS

1. Open **SQL Server Management Studio (SSMS)** and connect to `localhost,49216` using a named database administrator account (do not use `sa` if a named admin account is available).
2. Open [`database/security/phase3_5_least_privilege.sql`](database/security/phase3_5_least_privilege.sql), review every statement, and execute it (`F5`).
   - Confirm result set A (`sys.database_role_members`) returns **0 rows** for `chat2sql_reader` (no `db_datareader` or admin role).
   - Confirm result set B (`sys.database_permissions`) shows `CONNECT` on `DATABASE` plus `SELECT` (`GRANT`) strictly on the 12 authorized `dbo` tables.
   - Confirm result set C (`fn_my_permissions` under `EXECUTE AS USER = 'chat2sql_reader'`) returns `SELECT` for the 12 authorized tables and `NULL` for `dbo.DimEmployee` and `dbo.DimAccount`.
3. Open [`database/security/verify_phase3_5_permissions.sql`](database/security/verify_phase3_5_permissions.sql) and execute it (`F5`).
   - **Part 1 (Metadata Checks):** Confirm `IsDbDataReader = 0`, `IsDbDataWriter = 0`, `IsDbOwner = 0`, `IsDbDdlAdmin = 0`, `IsSecurityAdmin = 0`, `IsAccessAdmin = 0`, and **0 rows** in `sys.server_role_members`.
   - **Part 2 (Execution Checks):** Confirm every row in the final `@Results` summary table reports `Status = PASS`:
     - All 12 `SELECT dbo.<Table>` checks report `ActualOutcome = ALLOWED`
     - `SELECT dbo.DimEmployee` and `SELECT dbo.DimAccount` report `ActualOutcome = DENIED`
     - `INSERT`, `UPDATE`, and `DELETE` checks report `ActualOutcome = DENIED`
4. After SSMS verification succeeds, re-run the live Node.js read-only verification suite (`node test-phase2-access-control.js`, `node test-schema-service.js`, `node test-sql-service.js`, `node test-sql-validator.js`, `node test-whatsapp-webhook-integration.js`) to confirm end-to-end application compatibility under the newly restricted `chat2sql_reader` permissions.

---

## 5. Existing Application Test Results (Run Before Manual DB Permission Change)

No application `.js` files, `.env`, `database-schema.js` whitelists, or SQL Server permissions were modified in Phase 3.5. All 12 existing test suites passed:

### A. Offline / Mocked Suites (Standard Sandbox Mode)

| Command | Result | Scope |
|---|---|---|
| `node test-phase3-4-final-security-audit.js` | **10 PASSED, 0 FAILED** | SQL logging redaction, webhook reliability, session reliability, env/config guards, 3-user E2E isolation. |
| `node test-phase3-3-session-management.js` | **12 passed, 0 failed** | Session creation, expiration, history cap, 2-user isolation, follow-up context, security blocking. |
| `node test-phase3-2-webhook-security.js` | **15 PASSED, 0 FAILED** | HMAC verification, malformed payload handling, log redaction, deduplication. |
| `node test-phase3-1-validator-hardening.js` | **64 PASSED, 0 FAILED** | `@@` system variable block, metadata function block, function allowlist, CTEs/subqueries. |
| `node test-sql-security.js` | **58 PASSED, 0 FAILED** | DML/DDL/DCL/stacked statements/bypass resistance, mocked timeout and row bounds. |
| `node test-sql-refusal-messages.js` | **53 PASSED, 0 FAILED** | Intent detection (EN/FR) and exact French refusal messages. |
| `node test-grouped-queries-and-charts.js` | **18 PASSED, 0 FAILED** | Grouped counts/revenue, LLM fallback, dynamic chart detection & PNG generation. |

### B. Live SQL Server Read-Only Compatibility Suites (`Chat2SQL_Data` on `localhost:49216`)

| Command | Result | Notes |
|---|---|---|
| `node test-phase2-access-control.js` | **39 PASSED, 0 FAILED** | Read-only SQL Server checks across 12 enabled tables; validator rejections for `DimEmployee`, `DimAccount`, restricted columns. |
| `node test-sql-validator.js` | **13 PASSED, 0 FAILED** | Security rejections + live `SELECT` queries against SQL Server. |
| `node test-schema-service.js` | **Passed (exit 0)** | Retrieved all 12 allowed tables & 21 FK relationships; 0 unauthorized tables exposed. |
| `node test-sql-service.js` | **Passed (exit 0)** | Executed live `TOP 5` `DimCustomer` query (5 rows). |
| `node test-whatsapp-webhook-integration.js` | **7/7 PASSED (exit 0)** | Live webhook + SQL Server read queries + QuickChart PNG (`src/logs/chart-*.png`). Outbound Meta API test calls observed `OAuthException code 190` on test `ACCESS_TOKEN` and Gemini `429` quota fallback cleanly. |

---

## 6. Remaining Security Limitations

1. **Pending Manual Execution:** Because `phase3_5_least_privilege.sql` has not been executed yet, `chat2sql_reader` currently still retains `db_datareader` membership until the administrator runs the script in SSMS.
2. **Table-Level vs. Column-Level Database Grants:** Granting `SELECT` at the table level on the 12 `dbo` tables means SQL Server itself does not enforce column exclusions (such as `DimCustomer.EmailAddress`, `DimCustomer.Phone`, `DimCustomer.YearlyIncome`, `DimReseller.BankName`); column-level restrictions continue to rely on `src/config/database-schema.js`, `SchemaService`, and `SQLValidator`. If stricter engine-level column isolation is desired later, column-scoped `GRANT SELECT (col1, ...)` or read-only views would be required (taking care not to break `sys.columns` inspection or `SELECT *` on fully authorized tables like `DimCurrency`).
3. **Unreferenced Legacy Module (`src/database/connection.js`):** Not used by `SQLService`/`SchemaService`, which rely exclusively on `src/database/sqlserver.js`.
4. **External Environment Credentials:** Production deployment still requires setting `META_APP_SECRET` and a valid Meta `ACCESS_TOKEN` in `.env` (noted in Phase 3.4).

