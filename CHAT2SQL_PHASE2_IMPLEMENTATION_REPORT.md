# Chat2SQL Phase 2 — Configurable Database Schema & Access Control Implementation Report

## 1. Files Created and Modified

### Created
- [test-phase2-access-control.js](file:///D:/Chat2SQL/test-phase2-access-control.js) — Automated Phase 2 test suite covering table/column configuration, `SchemaService` metadata filtering, `PromptService` formatting, `SQLValidator` table/column/wildcard/CTE/subquery enforcement, `SQLIntentDetector`, live SQL Server execution, and mocked WhatsApp delivery (39 tests).
- [CHAT2SQL_PHASE2_IMPLEMENTATION_REPORT.md](file:///D:/Chat2SQL/CHAT2SQL_PHASE2_IMPLEMENTATION_REPORT.md) — This implementation report.

### Modified
- [database-schema.js](file:///D:/Chat2SQL/src/config/database-schema.js) — Replaced the flat 7-table array with `SCHEMA_ACCESS_CONFIG` (default-deny table + column access control with descriptions and `allowSelectAll` flags), while preserving `ALLOWED_TABLES` and adding `getEnabledTablesConfig`, `getDisabledTableNames`, `getTableConfig`, `isTableEnabled`, `isColumnAuthorized`, and `canSelectAllColumns`.
- [schema.service.js](file:///D:/Chat2SQL/src/services/schema.service.js) — Updated `SchemaService.getSchema` to query and return only `enabled: true` tables, only `allowedColumns`, descriptions, and foreign keys where both tables and both columns are authorized. Added `clearCache()`.
- [prompt.service.js](file:///D:/Chat2SQL/src/services/prompt.service.js) — Updated `formatSchemaText` and `buildSystemPrompt` to emit table/column descriptions, prohibit `SELECT *`, and explicitly instruct the LLM to use only authorized tables and columns.
- [sql-validator.js](file:///D:/Chat2SQL/src/utils/sql-validator.js) — Extended `SQLValidator` with recursive `SELECT`/CTE/subquery scope resolution to enforce column-level permissions across `SELECT`, `WHERE`, `JOIN ON`, `GROUP BY`, `HAVING`, and `ORDER BY`, block `SELECT *` / `alias.*` on tables with restricted columns, preserve `COUNT(*)` and `SELECT *` on fully-authorized tables/CTEs, and map unauthorized column errors to `UNAUTHORIZED_COLUMN`.
- [sql-refusal-messages.js](file:///D:/Chat2SQL/src/utils/sql-refusal-messages.js) — Added `UNAUTHORIZED_COLUMN` refusal message.
- [sql-intent-detector.js](file:///D:/Chat2SQL/src/utils/sql-intent-detector.js) — Synced disabled table checks dynamically with `getDisabledTableNames()` / `isTableEnabled()` and added explicit restricted SQL column detection (`UNAUTHORIZED_COLUMN`).
- [sqlserver.js](file:///D:/Chat2SQL/src/database/sqlserver.js) — Removed the dangerous `'sa'` default fallback for `DB_USER` and blocked connecting if `DB_USER` is missing or `'sa'`.
- [test-sql-service.js](file:///D:/Chat2SQL/test-sql-service.js), [test-sql-validator.js](file:///D:/Chat2SQL/test-sql-validator.js), [test-validator.js](file:///D:/Chat2SQL/test-validator.js), [test-sql-security.js](file:///D:/Chat2SQL/test-sql-security.js), [test-sql-refusal-messages.js](file:///D:/Chat2SQL/test-sql-refusal-messages.js), [test-grouped-queries-and-charts.js](file:///D:/Chat2SQL/test-grouped-queries-and-charts.js) — Updated existing test assertions that previously referenced `DimCustomer.EmailAddress`, `SELECT * FROM DimCustomer`, or disabled `DimGeography`.

---

## 2. New Access-Control Architecture

1. **Centralized Default-Deny Config (`SCHEMA_ACCESS_CONFIG`)**: Every table entry specifies `enabled`, `description`, `allowSelectAll`, `allowedColumns`, and `restrictedColumns`. Anything omitted from `SCHEMA_ACCESS_CONFIG` or marked `enabled: false` is denied by default; any column omitted from `allowedColumns` is denied by default.
2. **Metadata Filtering (`SchemaService` → `PromptService`)**: Only enabled tables, authorized columns, descriptions, and safe FKs enter the LLM system prompt.
3. **Pre-LLM Intent Guard (`SQLIntentDetector`)**: Blocks requests naming disabled tables or explicit restricted SQL columns before LLM invocation and returns the centralized French refusal message.
4. **AST-Scope SQL Validation (`SQLValidator` in `TextToSQLService` and `SQLService`)**: Validates every query twice (post-LLM and immediately pre-SQL-execution) for read-only structure, allowed tables, allowed columns, `SELECT *` safety, CTEs, subqueries, and safe aliases.
5. **Database Layer Hardening (`sqlserver.js`)**: Rejects missing `DB_USER` or `'sa'` login defaults; `SQLService` enforces query timeout (`15000ms`), `maxRows` (`1000`), and error sanitization.

---

## 3. Final Authorized Tables (12 Enabled) & Columns

| # | Table | Status | `allowSelectAll` | Authorized Columns |
|---|---|---|---|---|
| 1 | `DimCustomer` | Enabled (existing) | `false` | `CustomerKey`, `GeographyKey`, `CustomerAlternateKey`, `FirstName`, `LastName`, `MaritalStatus`, `Gender`, `TotalChildren`, `NumberChildrenAtHome`, `EnglishEducation`, `FrenchEducation`, `EnglishOccupation`, `FrenchOccupation`, `HouseOwnerFlag`, `NumberCarsOwned`, `DateFirstPurchase`, `CommuteDistance` |
| 2 | `DimDate` | Enabled (existing) | `false` | `DateKey`, `FullDateAlternateKey`, `DayNumberOfWeek`, `EnglishDayNameOfWeek`, `FrenchDayNameOfWeek`, `DayNumberOfMonth`, `DayNumberOfYear`, `WeekNumberOfYear`, `EnglishMonthName`, `FrenchMonthName`, `MonthNumberOfYear`, `CalendarQuarter`, `CalendarYear`, `CalendarSemester`, `FiscalQuarter`, `FiscalYear`, `FiscalSemester` |
| 3 | `DimProduct` | Enabled (existing) | `false` | `ProductKey`, `ProductAlternateKey`, `ProductSubcategoryKey`, `WeightUnitMeasureCode`, `SizeUnitMeasureCode`, `EnglishProductName`, `FrenchProductName`, `StandardCost`, `FinishedGoodsFlag`, `Color`, `SafetyStockLevel`, `ReorderPoint`, `ListPrice`, `Size`, `SizeRange`, `Weight`, `DaysToManufacture`, `ProductLine`, `DealerPrice`, `Class`, `Style`, `ModelName`, `EnglishDescription`, `FrenchDescription`, `StartDate`, `EndDate`, `Status` |
| 4 | `DimProductSubcategory` | Enabled (existing) | `false` | `ProductSubcategoryKey`, `ProductSubcategoryAlternateKey`, `EnglishProductSubcategoryName`, `FrenchProductSubcategoryName`, `ProductCategoryKey` |
| 5 | `DimProductCategory` | Enabled (existing) | `false` | `ProductCategoryKey`, `ProductCategoryAlternateKey`, `EnglishProductCategoryName`, `FrenchProductCategoryName` |
| 6 | `DimSalesTerritory` | Enabled (existing) | `false` | `SalesTerritoryKey`, `SalesTerritoryAlternateKey`, `SalesTerritoryRegion`, `SalesTerritoryCountry`, `SalesTerritoryGroup` |
| 7 | `FactInternetSales` | Enabled (existing) | `false` | `ProductKey`, `OrderDateKey`, `DueDateKey`, `ShipDateKey`, `CustomerKey`, `PromotionKey`, `CurrencyKey`, `SalesTerritoryKey`, `SalesOrderNumber`, `SalesOrderLineNumber`, `RevisionNumber`, `OrderQuantity`, `UnitPrice`, `ExtendedAmount`, `UnitPriceDiscountPct`, `DiscountAmount`, `ProductStandardCost`, `TotalProductCost`, `SalesAmount`, `TaxAmt`, `Freight`, `OrderDate`, `DueDate`, `ShipDate` |
| 8 | `DimGeography` | Enabled (new) | `false` | `GeographyKey`, `City`, `StateProvinceCode`, `StateProvinceName`, `CountryRegionCode`, `EnglishCountryRegionName`, `FrenchCountryRegionName`, `SalesTerritoryKey` |
| 9 | `DimCurrency` | Enabled (new) | `true` | `CurrencyKey`, `CurrencyAlternateKey`, `CurrencyName` |
| 10 | `DimPromotion` | Enabled (new) | `false` | `PromotionKey`, `PromotionAlternateKey`, `EnglishPromotionName`, `FrenchPromotionName`, `DiscountPct`, `EnglishPromotionType`, `FrenchPromotionType`, `EnglishPromotionCategory`, `FrenchPromotionCategory`, `StartDate`, `EndDate`, `MinQty`, `MaxQty` |
| 11 | `DimReseller` | Enabled (new) | `false` | `ResellerKey`, `GeographyKey`, `ResellerAlternateKey`, `BusinessType`, `ResellerName`, `NumberEmployees`, `OrderFrequency`, `OrderMonth`, `FirstOrderYear`, `LastOrderYear`, `ProductLine`, `AnnualSales`, `AnnualRevenue`, `YearOpened` |
| 12 | `FactResellerSales` | Enabled (new) | `false` | `ProductKey`, `OrderDateKey`, `DueDateKey`, `ShipDateKey`, `ResellerKey`, `PromotionKey`, `CurrencyKey`, `SalesTerritoryKey`, `SalesOrderNumber`, `SalesOrderLineNumber`, `RevisionNumber`, `OrderQuantity`, `UnitPrice`, `ExtendedAmount`, `UnitPriceDiscountPct`, `DiscountAmount`, `ProductStandardCost`, `TotalProductCost`, `SalesAmount`, `TaxAmt`, `Freight`, `OrderDate`, `DueDate`, `ShipDate` |

---

## 4. Restricted Tables and Columns

### Disabled / Unlisted Tables
- **`DimEmployee`** (`enabled: false`) — Excluded due to sensitive HR/PII/compensation fields (`EmployeeNationalIDAlternateKey`, `ParentEmployeeNationalIDAlternateKey`, `BirthDate`, `LoginID`, `EmailAddress`, `Phone`, `MaritalStatus`, `EmergencyContactName`, `EmergencyContactPhone`, `PayFrequency`, `BaseRate`, `VacationHours`, `SickLeaveHours`, `EmployeePhoto`).
- **`DimAccount`** (`enabled: false`) — Excluded because it is an internal chart of accounts without an enabled finance fact table.
- **All other unlisted database tables** (e.g., `FactFinance`, `DatabaseLog`, `ProspectiveBuyer`, `FactCallCenter`, etc.) — Blocked by default-deny policy.

### Restricted Columns on Enabled Tables
- **`DimCustomer`**: `EmailAddress`, `Phone`, `AddressLine1`, `AddressLine2`, `BirthDate`, `YearlyIncome`, `Title`, `MiddleName`, `Suffix`, `NameStyle`
- **`DimGeography`**: `PostalCode`, `IpAddressLocator`, `SpanishCountryRegionName`
- **`DimReseller`**: `Phone`, `AddressLine1`, `AddressLine2`, `BankName`, `MinPaymentType`, `MinPaymentAmount`
- **`FactResellerSales`**: `EmployeeKey` (linked to disabled `DimEmployee`), `CarrierTrackingNumber`, `CustomerPONumber`
- **`FactInternetSales`**: `CarrierTrackingNumber`, `CustomerPONumber`
- **`DimProduct`**: `LargePhoto`, `SpanishProductName`, `ChineseDescription`, `ArabicDescription`, `HebrewDescription`, `ThaiDescription`, `GermanDescription`, `JapaneseDescription`, `TurkishDescription`
- **`DimSalesTerritory`**: `SalesTerritoryImage`
- **`DimDate`**: `SpanishDayNameOfWeek`, `SpanishMonthName`
- **`DimProductCategory`**: `SpanishProductCategoryName`
- **`DimProductSubcategory`**: `SpanishProductSubcategoryName`
- **`DimPromotion`**: `SpanishPromotionName`, `SpanishPromotionType`, `SpanishPromotionCategory`

---

## 5. SQLValidator Security Improvements

- Tracks table aliases (`aliasMap`), CTE output columns (`cteMap`), derived-table columns, `SELECT` output aliases, and outer scopes for correlated subqueries.
- Enforces column authorization across `SELECT`, `JOIN ON`, `WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, expressions, aggregates (`COUNT(EmailAddress)` rejected), `CAST`/`CONVERT`, and `DATEPART`/`DATEDIFF`.
- Rejects `SELECT *` and `alias.*` when any referenced table has `allowSelectAll: false` (`UNAUTHORIZED_COLUMN`), while permitting `COUNT(*)` and `SELECT *` on `DimCurrency` (`allowSelectAll: true`) or safe CTEs projecting only authorized columns.
- Rejects subqueries in `FROM`, `WHERE`, and `ORDER BY` that reference disabled tables or restricted columns.

---

## 6. Tests Executed and Results

All suites ran after the final edits:

| Test Suite | Result |
|---|---|
| `node test-phase2-access-control.js` | **39 passed, 0 failed** (live SQL Server + schema + prompt + validator + intent + WhatsApp refusal) |
| `node test-sql-refusal-messages.js` | **53 passed, 0 failed** |
| `node test-sql-security.js` | **58 passed, 0 failed** |
| `node test-grouped-queries-and-charts.js` | **18 passed, 0 failed** |
| `node test-validator.js` | **Passed** (`SELECT` allowed; `DELETE`, `DROP`, `UPDATE`, stacked query rejected) |
| `node test-result-formatter.service.js` | **7 passed, 0 failed** |
| `node test-sql-validator.js` | **13 passed, 0 failed** (live SQL Server) |
| `node test-schema-service.js` | **Passed** (12/12 enabled tables, 21 safe FKs, 0 unauthorized tables) |
| `node test-sql-service.js` | **Passed** (5 `DimCustomer` rows using authorized columns) |
| `node test-whatsapp-webhook-integration.js` | **7/7 passed** (Express `/`, `/webhook`, deduplication, `Top 5` chart generation, pre-LLM block of `DELETE FROM DimCustomer;`; outbound Meta calls fail on test number `#131030` as expected) |

---

## 7. Remaining Risks, Limitations, and Recommended Next Steps

1. **Custom tokenizer vs. full T-SQL AST parser**: `SQLValidator` uses a custom T-SQL lexer and recursive scope validator (zero external dependencies) rather than a full compiler-grade T-SQL parser. Unusual T-SQL constructs (e.g., `APPLY` invoking table-valued functions or unparenthesized complex `PIVOT`/`UNPIVOT`) will be conservatively rejected, and `SELECT` alias resolution in `ORDER BY` assumes standard `AS Alias` / trailing alias syntax. For full T-SQL grammar coverage, adopting `node-sql-parser` (TransactSQL mode) or an external T-SQL AST service is recommended.
2. **Database-layer `db_datareader` permission scope**: Application-level restrictions do not replace SQL Server permissions. Ensure `chat2sql_reader` in SQL Server is switched from broad `db_datareader` to explicit `GRANT SELECT` on only the 12 enabled tables (and column-level `GRANT SELECT` / `DENY` on restricted columns).
3. **Natural-language PII paraphrases**: `SQLIntentDetector` blocks explicit SQL column names (`EmailAddress`, `YearlyIncome`, etc.) pre-LLM, while prose requests like `"customer emails"` rely on `SchemaService`/`PromptService` withholding the column and `SQLValidator` rejecting any generated SQL referencing `EmailAddress`.

