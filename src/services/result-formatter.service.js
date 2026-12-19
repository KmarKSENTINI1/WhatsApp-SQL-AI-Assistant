/**
 * Service responsible for formatting raw SQL recordsets into clean,
 * phone-readable WhatsApp text messages.
 */
class ResultFormatterService {
    constructor() {
        this.DEFAULT_MAX_ROWS = 20;
        this.DEFAULT_MAX_MESSAGE_LENGTH = 4000;
    }

    /**
     * Main entry point to format an array of database records into WhatsApp text.
     * 
     * @param {Array<Object>} records - Raw recordset array from SQL execution.
     * @param {Object} [options={}] - Formatting options.
     * @param {string} [options.question] - Original user question.
     * @param {string} [options.sql] - Generated SQL query (not shown unless showSql=true).
     * @param {boolean} [options.showSql=false] - Whether to include SQL in response.
     * @param {number} [options.maxRows=20] - Maximum rows to render.
     * @param {number} [options.maxMessageLength=4000] - Maximum message character length.
     * @returns {string} Formatted WhatsApp text string.
     */
    formatResult(records, options = {}) {
        const maxRows = options.maxRows || this.DEFAULT_MAX_ROWS;
        const maxMessageLength = options.maxMessageLength || this.DEFAULT_MAX_MESSAGE_LENGTH;

        // 1. Handle Empty / Invalid / Null recordsets
        if (!records || !Array.isArray(records) || records.length === 0) {
            return '🔎 Aucun résultat trouvé.';
        }

        const totalCount = records.length;
        const displayRecords = this._normalizeRecordsForDisplay(
            records.slice(0, maxRows),
            options
        );
        const hasMoreRows = totalCount > maxRows;
        const keys = Object.keys(displayRecords[0] || {});

        if (keys.length === 0) {
            return '🔎 Aucun résultat trouvé.';
        }

        // 2. Build Title Header
        let message = '';
        if (options.question) {
            message += `📊 *${this._cleanTitle(options.question)}*\n\n`;
        } else {
            message += `📊 *Résultats*\n\n`;
        }

        // 3. Format based on shape (Single cell, Single row, 2 columns, Multi columns)
        if (totalCount === 1 && keys.length === 1) {
            message += this._formatSingleValue(displayRecords[0], keys[0]);
        } else if (totalCount === 1) {
            message += this._formatSingleRecord(displayRecords[0]);
        } else if (keys.length <= 2) {
            message += this._formatTwoColumnsList(displayRecords, keys);
        } else {
            message += this._formatMultiColumnList(displayRecords, keys);
        }

        // 4. Append row count footnote if truncated by maxRows
        if (hasMoreRows) {
            message += `\n\nℹ️ Affichage des ${maxRows} premiers résultats sur ${totalCount}.`;
        }

        // 5. Append optional SQL query if explicitly requested
        if (options.showSql && options.sql) {
            message += `\n\n\`\`\`sql\n${options.sql}\n\`\`\``;
        }

        // 6. Enforce character limit truncation
        if (message.length > maxMessageLength) {
            message = this._truncateMessage(message, maxMessageLength);
        }

        return message.trim();
    }

    /**
     * Normalizes rows for clean WhatsApp display:
     * - Combines FirstName + LastName into CustomerName
     * - Omits technical CustomerKey unless explicitly requested in the question
     */
    _normalizeRecordsForDisplay(records, options = {}) {
        const questionLower = String(options.question || '').toLowerCase();
        const customerKeyRequested = /\b(customerkey|customer_key|identifiant|id\s*client|client\s*id|cle\s*client)\b/i.test(questionLower);

        return records.map(row => {
            if (!row || typeof row !== 'object') return row;
            const entries = Object.entries(row);
            const firstEntry = entries.find(([k]) => k.toLowerCase() === 'firstname');
            const lastEntry = entries.find(([k]) => k.toLowerCase() === 'lastname');
            const hasCustomerNames = Boolean(firstEntry || lastEntry);

            const normalized = {};
            let insertedCustomerName = false;
            let deferredCustomerKey = undefined;

            for (const [key, val] of entries) {
                const lower = key.toLowerCase();

                if (lower === 'customerkey') {
                    if (!customerKeyRequested && entries.length > 1) {
                        continue;
                    }
                    if (hasCustomerNames) {
                        deferredCustomerKey = [key, val];
                        continue;
                    }
                }

                if (hasCustomerNames && (lower === 'firstname' || lower === 'lastname')) {
                    if (!insertedCustomerName) {
                        const first = firstEntry && firstEntry[1] !== null && firstEntry[1] !== undefined
                            ? String(firstEntry[1]).trim()
                            : '';
                        const last = lastEntry && lastEntry[1] !== null && lastEntry[1] !== undefined
                            ? String(lastEntry[1]).trim()
                            : '';
                        const fullName = `${first} ${last}`.trim();
                        normalized.CustomerName = fullName || 'N/A';
                        insertedCustomerName = true;
                        if (deferredCustomerKey) {
                            normalized[deferredCustomerKey[0]] = deferredCustomerKey[1];
                            deferredCustomerKey = undefined;
                        }
                    }
                    continue;
                }

                normalized[key] = val;
            }

            if (deferredCustomerKey) {
                normalized[deferredCustomerKey[0]] = deferredCustomerKey[1];
            }

            return Object.keys(normalized).length > 0 ? normalized : row;
        });
    }

    /**
     * Maps technical SQL metric column names to readable display labels.
     */
    _getReadableLabel(keyName) {
        const lower = String(keyName || '').toLowerCase();
        if (lower === 'totalsales' || lower === 'totalresellersales' || lower === 'salesamount') {
            return 'Revenue';
        }
        if (lower === 'ordercount' || lower === 'nombreachats') {
            return 'Number of orders';
        }
        if (lower === 'totalquantity' || lower === 'orderquantity') {
            return 'Quantity sold';
        }
        return keyName;
    }

    /**
     * Formats a single scalar value (e.g. SELECT SUM(SalesAmount)).
     */
    _formatSingleValue(record, key) {
        const rawValue = record[key];
        const formattedVal = this._formatValue(rawValue, key);
        return `*${formattedVal}*`;
    }

    /**
     * Formats a single record with multiple fields (e.g. single Customer record).
     */
    _formatSingleRecord(record) {
        const lines = [];
        for (const [key, val] of Object.entries(record)) {
            const label = this._getReadableLabel(key);
            const formattedVal = this._formatValue(val, key);
            lines.push(`• *${label}*: ${formattedVal}`);
        }
        return lines.join('\n');
    }

    /**
     * Formats multiple rows with 1 or 2 columns as a clean numbered list
     * with entity name on one line and readable metric on the next line.
     */
    _formatTwoColumnsList(records, keys) {
        const lines = [];
        const col1 = keys[0];
        const col2 = keys[1];

        records.forEach((row, idx) => {
            const val1 = this._formatValue(row[col1], col1);
            if (keys.length === 1) {
                lines.push(`${idx + 1}. *${val1}*`);
            } else {
                const label2 = this._getReadableLabel(col2);
                const val2 = this._formatValue(row[col2], col2);
                lines.push(`${idx + 1}. *${val1}*\n   • ${label2}: ${val2}`);
            }
        });

        return lines.join('\n');
    }

    /**
     * Formats multiple rows with 3+ columns into a compact readable layout.
     */
    _formatMultiColumnList(records, keys) {
        const lines = [];
        const primaryEntityKey = keys.find(k =>
            /^(customername|productname|resellername|territoryname|countryname|categoryname)$/i.test(k)
        );

        records.forEach((row, idx) => {
            if (primaryEntityKey) {
                const headerVal = this._formatValue(row[primaryEntityKey], primaryEntityKey);
                lines.push(`${idx + 1}. *${headerVal}*`);
                for (const k of keys) {
                    if (k === primaryEntityKey) continue;
                    const label = this._getReadableLabel(k);
                    const v = this._formatValue(row[k], k);
                    lines.push(`   • ${label}: ${v}`);
                }
            } else {
                const val1 = this._formatValue(row[keys[0]], keys[0]);
                const val2 = this._formatValue(row[keys[1]], keys[1]);
                lines.push(`${idx + 1}. *${val1} ${val2}*`);

                for (let i = 2; i < keys.length; i++) {
                    const k = keys[i];
                    const label = this._getReadableLabel(k);
                    const v = this._formatValue(row[k], k);
                    lines.push(`   • ${label}: ${v}`);
                }
            }
        });

        return lines.join('\n');
    }

    /**
     * Generic value formatter for data types (Numbers, Nulls, Dates, Booleans).
     */
    _formatValue(value, keyName = '') {
        if (value === null || value === undefined) {
            return 'N/A';
        }

        if (typeof value === 'boolean') {
            return value ? 'Oui' : 'Non';
        }

        if (value instanceof Date) {
            return value.toISOString().split('T')[0];
        }

        if (typeof value === 'number') {
            // Check if key represents a Key/ID/Year (don't format decimals for IDs/Years)
            const isKeyOrYear = /key$|id$|code$|year$/i.test(keyName);

            if (Number.isInteger(value)) {
                if (isKeyOrYear) {
                    return value.toString();
                }
                return value.toLocaleString('en-US');
            } else {
                // Decimal / Currency numbers
                return value.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                });
            }
        }

        // ISO Date String detection (e.g., "2026-09-21T00:00:00.000Z")
        if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
            return value.split('T')[0];
        }

        return String(value).trim();
    }

    /**
     * Safely truncates message string at line boundary if exceeding max length.
     */
    _truncateMessage(text, maxLen) {
        const truncationNotice = '\n\n⚠️ Message tronqué pour respecter la limite d\'affichage.';
        const targetLen = maxLen - truncationNotice.length;

        let truncated = text.substring(0, targetLen);
        const lastNewline = truncated.lastIndexOf('\n');

        if (lastNewline > 0) {
            truncated = truncated.substring(0, lastNewline);
        }

        return truncated + truncationNotice;
    }

    /**
     * Helper to clean question for title display.
     */
    _cleanTitle(title) {
        if (!title) return '';
        return title.trim().replace(/\?+$/, '?');
    }
}

module.exports = new ResultFormatterService();
