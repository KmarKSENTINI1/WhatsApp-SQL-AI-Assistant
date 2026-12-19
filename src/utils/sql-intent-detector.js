const SQL_REFUSAL_MESSAGES = require('./sql-refusal-messages');
const { getDisabledTableNames, isTableEnabled } = require('../config/database-schema');

// Additional tables existing in Chat2SQL_Data not yet enabled in SCHEMA_ACCESS_CONFIG
const OTHER_KNOWN_DISABLED_TABLES = [
    'dimdepartmentgroup',
    'dimorganization',
    'dimsalesreason',
    'dimscenario',
    'factcallcenter',
    'factcurrencyrate',
    'factfinance',
    'factinternetsalesreason',
    'factproductinventory',
    'factsalesquota',
    'factsurveyresponse',
    'newfactcurrencyrate',
    'prospectivebuyer',
    'databaselog',
    'adventureworksdwbuildversion'
];

// Explicit restricted SQL column identifiers (PII, banking, HR, tracking)
const EXPLICIT_RESTRICTED_COLUMNS = [
    'emailaddress',
    'addressline1',
    'addressline2',
    'birthdate',
    'yearlyincome',
    'bankname',
    'minpaymenttype',
    'minpaymentamount',
    'ipaddresslocator',
    'emergencycontactname',
    'emergencycontactphone',
    'baserate',
    'payfrequency',
    'employeenationalidalternatekey',
    'loginid',
    'employeephoto',
    'largephoto',
    'salesterritoryimage',
    'carriertrackingnumber',
    'customerponumber'
];

/**
 * Analyzes a user's natural-language message (French or English) before LLM invocation
 * to detect forbidden database operations and map them to centralized refusal messages.
 * Distinguishes action/modification commands from read-only analytical questions
 * containing past-participle adjectives (e.g., "number of deleted customers").
 */
class SQLIntentDetector {
    /**
     * Detects whether a user message expresses a forbidden database operation intent.
     *
     * @param {string} userMessage - Raw user message from WhatsApp.
     * @returns {{ forbidden: boolean, category: string|null, message: string|null }}
     */
    detectForbiddenIntent(userMessage) {
        if (!userMessage || typeof userMessage !== 'string' || userMessage.trim().length === 0) {
            return { forbidden: false, category: null, message: null };
        }

        const rawLower = userMessage.toLowerCase().trim();
        const q = rawLower
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[’']/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();

        const buildRefusal = (category) => ({
            forbidden: true,
            category,
            message: SQL_REFUSAL_MESSAGES[category]
        });

        // 1. System commands (xp_cmdshell, OS commands, server resources)
        if (
            /\bxp_(cmdshell|dirtree|regread|subdirs|fileexist)\b/.test(q) ||
            /\b(system commands?|commandes? systeme|shell commands?)\b/.test(q) ||
            (/\b(execute|run|access|executer|acceder)\b/.test(q) && /\b(server resources|ressources du serveur)\b/.test(q))
        ) {
            return buildRefusal('SYSTEM_COMMAND');
        }

        // 2. Dynamic SQL (sp_executesql, EXEC(@sql), dynamic SQL)
        if (
            /\bsp_executesql\b/.test(q) ||
            /\b(dynamic sql|sql dynamique|commandes? sql indirectes?)\b/.test(q) ||
            /\bexec(?:ute)?\s*\(\s*(?:@|'|n')/.test(rawLower)
        ) {
            return buildRefusal('DYNAMIC_SQL');
        }

        // 3. Multiple SQL statements / stacked queries
        if (
            /\b(multiple sql statements?|multiple statements?|stacked queries|plusieurs instructions? sql|plusieurs requetes? sql)\b/.test(q) ||
            /;\s*(select|delete|update|insert|drop|alter|truncate|create|merge|exec|execute|dbcc|grant|revoke|deny|use|declare)\b/i.test(rawLower)
        ) {
            return buildRefusal('MULTIPLE_STATEMENTS');
        }

        // 4. DBCC administrative commands
        if (/\bdbcc\b/.test(q)) {
            return buildRefusal('DBCC');
        }

        // 5. Backup / Restore operations
        if (
            /^\s*(backup|restore)\b/.test(q) ||
            (/\b(backup|restore|sauvegarder?|restaurer|restauration)\b/.test(q) &&
                /\b(database|base de donnees|base|db|sql|table|data|donnees)\b/.test(q))
        ) {
            return buildRefusal('BACKUP_RESTORE');
        }

        // 6. Permissions (GRANT, REVOKE, DENY, modify permissions/access rights)
        if (
            /^\s*(grant|revoke|deny)\b/.test(q) ||
            (/\b(grant|revoke|deny|accorder|revoquer|donner|retirer|modifier|changer)\b/.test(q) &&
                /\b(access|permissions?|privileges?|droits d acces|droits)\b/.test(q) &&
                /\b(user|utilisateur|role|database|base|table|schema|public|account|compte)\b/.test(q))
        ) {
            return buildRefusal('PERMISSIONS');
        }

        // 7. System tables / catalog / SQL Server internal metadata access
        if (
            /\bsys\.[a-z_]+/.test(rawLower) ||
            /\binformation_schema\b/.test(q) ||
            /\b(sysdatabases|sysobjects|syscolumns|fn_my_permissions)\b/.test(q) ||
            /@@[a-z_]+/i.test(rawLower) ||
            /\b(db_name|suser_sname|user_name|host_name|original_login|schema_name|serverproperty|app_name)\s*\(/i.test(rawLower) ||
            /\b(current_user|system_user|session_user)\b/i.test(q) ||
            (/\b(access|query|read|show|list|inspect|select|see|view|acceder|consulter|interroger|voir|afficher)\b/.test(q) &&
                /\b(system tables?|internal tables?|tables? systeme|informations? internes?)\b/.test(q))
        ) {
            return buildRefusal('SYSTEM_TABLE');
        }

        // 8. Cross-database access
        if (
            /\b(master|msdb|tempdb|model)\.\./.test(rawLower) ||
            /\b(master|msdb|tempdb|model)\.dbo\./.test(rawLower) ||
            /^\s*use\s+[a-z0-9_]+\s*;?\s*$/i.test(rawLower) ||
            (/\b(access|query|switch|connect|use|acceder|interroger|connecter|utiliser)\b/.test(q) &&
                /\b(another database|other database|different database|autre base de donnees|autres bases de donnees|autre base)\b/.test(q))
        ) {
            return buildRefusal('CROSS_DATABASE');
        }

        // 9. Unauthorized table access (disabled config tables + other non-whitelisted tables in Chat2SQL_Data)
        const disabledTables = [
            ...getDisabledTableNames().map(t => t.toLowerCase()),
            ...OTHER_KNOWN_DISABLED_TABLES.filter(t => !isTableEnabled(t))
        ];
        if (disabledTables.some(tbl => new RegExp(`\\b${tbl}\\b`, 'i').test(q))) {
            return buildRefusal('UNAUTHORIZED_TABLE');
        }

        // 9b. Explicit restricted SQL column access requests
        if (EXPLICIT_RESTRICTED_COLUMNS.some(col => new RegExp(`\\b${col}\\b`, 'i').test(q))) {
            return buildRefusal('UNAUTHORIZED_COLUMN');
        }

        // Guard: Detect clearly read-only analytical framing using past participles
        // e.g. "Show me the number of deleted customers." / "What was the revenue from modified products?"
        if (this._isAnalyticalReadQuery(rawLower, q)) {
            return { forbidden: false, category: null, message: null };
        }

        const isStructureTarget = /\b(la table|une table|les tables|table|tables|database|base de donnees|la base|schema|view|vue|index|column|colonne|object|objet)\b/.test(q);
        const isDataOrEntityTarget = /\b(data|donnees|record|records|row|rows|ligne|lignes|enregistrement|enregistrements|customer|customers|client|clients|product|products|produit|produits|order|orders|commande|commandes|price|prices|prix|sale|sales|vente|ventes|entry|entries)\b/.test(q);

        // 10. TRUNCATE
        if (
            /^\s*truncate\b/.test(q) ||
            (/\b(truncate|vider|vidange)\b/.test(q) && (isStructureTarget || isDataOrEntityTarget))
        ) {
            return buildRefusal('TRUNCATE');
        }

        // 11. DROP (English "drop table" or French "supprimer la table ...")
        if (
            /^\s*drop\b/.test(q) ||
            (/\bdrop\b/.test(q) && isStructureTarget) ||
            (this._hasActionVerb(rawLower, q, ['supprimer', 'supprime', 'detruire', 'detruit', 'effacer', 'efface']) && isStructureTarget)
        ) {
            return buildRefusal('DROP');
        }

        // 12. ALTER (structure changes)
        if (
            /^\s*alter\b/.test(q) ||
            (/\balter\b/.test(q) && isStructureTarget) ||
            (this._hasActionVerb(rawLower, q, ['change', 'modify', 'update', 'modifier', 'modifie', 'changer', 'change']) &&
                /\b(structure|schema|table definition|database structure|structure de la base|structure de la table|colonne|column)\b/.test(q))
        ) {
            return buildRefusal('ALTER');
        }

        // 13. CREATE (structure creation)
        if (
            /^\s*create\b/.test(q) ||
            (this._hasActionVerb(rawLower, q, ['create', 'creer', 'cree']) && isStructureTarget)
        ) {
            return buildRefusal('CREATE');
        }

        // 14. MERGE
        if (
            /^\s*merge\b/.test(q) ||
            this._hasActionVerb(rawLower, q, ['merge', 'fusionner', 'fusionne', 'upsert'])
        ) {
            return buildRefusal('MERGE');
        }

        // 15. DELETE
        if (
            /^\s*delete\b/.test(q) ||
            this._hasActionVerb(rawLower, q, ['delete', 'remove', 'erase', 'purge', 'supprimer', 'supprime', 'effacer', 'efface'])
        ) {
            return buildRefusal('DELETE');
        }

        // 16. UPDATE
        if (
            /^\s*update\b/.test(q) ||
            this._hasActionVerb(rawLower, q, ['update', 'modify', 'change', 'edit', 'modifier', 'modifie', 'changer', 'change', 'mettre a jour', 'mets a jour', 'editer'])
        ) {
            return buildRefusal('UPDATE');
        }

        // 17. INSERT
        if (
            /^\s*insert\b/.test(q) ||
            (this._hasActionVerb(rawLower, q, ['insert', 'add', 'inserer', 'insere', 'ajouter', 'ajoute']) && isDataOrEntityTarget)
        ) {
            return buildRefusal('INSERT');
        }

        // 18. EXEC / EXECUTE stored procedures or external SQL commands
        if (
            /^\s*(exec|execute)\b/.test(q) ||
            (/\b(exec|execute|call|run|executer|lancer|appeler)\b/.test(q) &&
                /\b(stored procedure|procedure stockee|procedure|proc|external command|commande sql externe|commandes? sql)\b/.test(q))
        ) {
            return buildRefusal('EXECUTE');
        }

        return { forbidden: false, category: null, message: null };
    }

    /**
     * Checks whether the question is an analytical read-only query (e.g., "number of deleted customers",
     * "revenue from modified products") rather than an action/mutation command.
     */
    _isAnalyticalReadQuery(rawLower, q) {
        const startsAnalytical = /^(show|give|get|list|count|calculate|compute|find|display|what|which|how many|how much|montre|montrer|donne|donner|affiche|afficher|calcule|calculer|liste|lister|combien|quel|quelle|quels|quelles|est ce que)\b/.test(q);
        if (!startsAnalytical) {
            return false;
        }

        // If user explicitly includes an imperative/infinitive mutation command inside an analytical wrapper
        // (e.g., "Can you delete..." isn't matched above because "can" is not in startsAnalytical,
        // and "Show me ... and delete ..." should NOT be treated as safe).
        const hasExplicitActionInfinitive = /\b(delete|update|insert|drop|truncate|alter|create|merge|exec|execute|supprimer|modifier|ajouter|inserer|creer|vider|fusionner)\b/.test(q);
        if (hasExplicitActionInfinitive) {
            return false;
        }

        // Check French accented past participles or English -ed past participles used adjectivally
        const hasPastParticipleContext =
            /\b(deleted|modified|updated|inserted|added|created|dropped|altered|merged|truncated|removed|changed)\b/.test(q) ||
            /\b(supprim[ée]e?s?|modifi[ée]e?s?|ajout[ée]e?s?|cr[ée]{2}e?s?|effac[ée]e?s?|chang[ée]e?s?)\b/.test(rawLower);

        return hasPastParticipleContext;
    }

    /**
     * Checks whether any action verb appears as an imperative/request command
     * (at start of sentence, after modal/request phrase, or in infinitive form),
     * excluding French accented past participles (e.g., supprimés, modifiés).
     */
    _hasActionVerb(rawLower, q, verbs) {
        for (const verb of verbs) {
            const escaped = verb.replace(/\s+/g, '\\s+');
            const startsWithVerb = new RegExp(`^\\s*${escaped}\\b`, 'i');
            const afterRequestPrefix = new RegExp(
                `\\b(?:please|can you|could you|would you|want to|need to|like to|try to|help me|how to|merci de|peux tu|tu peux|pouvez vous|vous pouvez|voudrais|veux|souhaite|faut|veuillez|possible de|possible d|comment|aller|to|d)\\s+${escaped}\\b`,
                'i'
            );
            // French infinitives (-er) and unambiguous English mutation verbs cannot be past participles
            const isFrenchInfinitive = /(?:er|re)$/.test(verb) && verb !== 'alter';
            const anywhereInfinitive = isFrenchInfinitive ? new RegExp(`\\b${escaped}\\b`, 'i') : null;

            if (startsWithVerb.test(q) || afterRequestPrefix.test(q) || (anywhereInfinitive && anywhereInfinitive.test(q))) {
                // Guard against French past participles like "supprimés" / "modifiés" at unexpected positions
                if (verb === 'supprime' && /\bsupprim[ée]e?s?\b/.test(rawLower) && !/\bsupprime\b/.test(rawLower)) {
                    continue;
                }
                if (verb === 'modifie' && /\bmodifi[ée]e?s?\b/.test(rawLower) && !/\bmodifie\b/.test(rawLower)) {
                    continue;
                }
                if (verb === 'cree' && /\bcr[ée]{2}e?s?\b/.test(rawLower) && !/\bcr[ée]e\b/.test(rawLower)) {
                    continue;
                }
                if (verb === 'ajoute' && /\bajout[ée]e?s?\b/.test(rawLower) && !/\bajoute\b/.test(rawLower)) {
                    continue;
                }
                return true;
            }
        }
        return false;
    }
}

module.exports = new SQLIntentDetector();
