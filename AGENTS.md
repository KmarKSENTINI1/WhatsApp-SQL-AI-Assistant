<!-- bmad:context -->
<!-- Verified 2026-11-12 against local-unversioned. Managed by bmad-project-context; edits inside this block are replaced on refresh. Keep anything you want preserved outside the markers. -->

## Chat2SQL

WhatsApp conversational assistant translating natural language into read-only Microsoft SQL Server queries (T-SQL). Node.js, Express, mssql, Meta WhatsApp Cloud API (Graph API v25.0), with dual LLM provider support (OpenAI `gpt-4o-mini` and Gemini `gemini-3.6-flash`). BMAD planning and implementation artifacts live in `_bmad-output/`.

## Policy

- Brownfield codebase: preserve existing functionality; never rewrite or refactor working code unless explicitly instructed.
- Strictly read-only database operations: never introduce, permit, or bypass validation for `INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `TRUNCATE`, `CREATE`, `MERGE`, `EXEC`, `EXECUTE`, `GRANT`, `REVOKE`, `SHUTDOWN`, `WAITFOR`, or `INTO`.
- Never expose, log, or commit credentials from `.env` (protect `ACCESS_TOKEN`, `DB_PASSWORD`, `OPENAI_API_KEY`, `GEMINI_API_KEY`).
- Never delete existing files or modify `package.json` dependencies without explicit user confirmation.
- Changes outside project context documentation require prior user approval.

## Where things are

- Application entry points: `src/server.js` (HTTP listener & port binding) and `src/app.js` (Express middleware & route mounting).
- WhatsApp webhook ingress: `src/routes/webhook.routes.js` and `src/controllers/webhook.controller.js`.
- Conversational orchestrator: `src/services/chat2sql.service.js` (webhook event processing, deduplication, messaging response).
- Text-to-SQL translation: `src/services/text-to-sql.service.js` and `src/services/llm.service.js`.
- SQL validation & execution: `src/utils/sql-validator.js` and `src/services/sql.service.js`.
- Database schema metadata: `src/services/schema.service.js` and table whitelist in `src/config/database-schema.js`.
- WhatsApp outbound messaging: `src/services/whatsapp.service.js`.
- Chart generation & formatting: `src/services/chart.service.js` and `src/services/result-formatter.service.js`.
- In-memory conversation sessions: `src/services/session.service.js`.

## Running and verifying

- Start dev server: `npm run dev` (runs `nodemon src/server.js`).
- Start production server: `npm start` (runs `node src/server.js`).
- Unit validation (offline, no database required): `node test-validator.js` and `node test-result-formatter.service.js`.
- SQL validator security test: `node test-sql-validator.js` (validation rejections pass offline; valid query executions require SQL Server running on port 49216).
- Webhook integration test: `node test-whatsapp-webhook-integration.js` (requires local SQL Server).
- Note on `src/utils/testRunner.js`: currently contains broken call signatures (`sqlService.validateQuery` and 1-arg `llmService.generateSQL`); prefer running individual `node test-*.js` scripts.

## Conventions that differ from defaults

- Query validation happens strictly BEFORE database connection: `sqlService.executeQuery` invokes `sqlValidator.validate(query)` prior to pool connection.
- Table access is strictly whitelisted: `schema.service.js` only exposes tables declared in `ALLOWED_TABLES` (`src/config/database-schema.js`).
- Dual LLM fallback hierarchy: `llm.service.js` tries OpenAI first -> Gemini (REST endpoint via axios) second -> local fallback SQL third.
- Webhook deduplication: `chat2sql.service.js` tracks up to 1000 message IDs in an in-memory Set to ignore duplicate Meta webhook deliveries.
- Database connection module: active queries use `src/database/sqlserver.js` (`connectDB`); `src/database/connection.js` is an unreferenced alternate module.

## Known pitfalls

- Method confusion on `sqlService`: validation lives in `src/utils/sql-validator.js` (`sqlValidator.validate(query)`), not on `sqlService`. Calling `sqlService.validateQuery` throws `TypeError`.
- Signature for `llmService.generateSQL`: requires two arguments `(systemPrompt, userQuestion)`. Calling with one argument causes `userQuestion.toLowerCase()` crash in prompt fallback.
- Chart image destination: `chartService.generateChartPNG` writes PNG images directly to `src/logs/`; do not mistake generated `chart-*.png` files for source files.
- Unmounted stubs: `src/routes/sql.routes.js`, `src/routes/auth.routes.js`, `src/controllers/sql.controller.js`, `src/controllers/auth.controller.js`, `src/config/db.js`, `src/utils/helpers.js`, and `src/utils/constants.js` are empty 1-line stubs. Do not import them expecting implementations.
- Backup files in source tree: `src/services/llm.service.backup.js` is an unreferenced legacy file; make all changes in `src/services/llm.service.js`.

<!-- /bmad:context -->

