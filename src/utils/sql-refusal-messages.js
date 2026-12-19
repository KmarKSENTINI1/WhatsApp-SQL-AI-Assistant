/**
 * Centralized mapping of forbidden SQL operation categories to their
 * exact French refusal messages returned to WhatsApp users.
 * Single source of truth used by intent detection, SQLValidator, and orchestration services.
 */
const SQL_REFUSAL_MESSAGES = Object.freeze({
    // Data Modification Operations
    DELETE: "Désolé, je ne peux pas supprimer des données de la base de données. Je peux uniquement consulter et analyser les données avec des requêtes SQL en lecture seule (SELECT).",
    UPDATE: "Désolé, je ne peux pas modifier les données de la base de données. Je peux uniquement consulter et analyser les données avec des requêtes SQL en lecture seule (SELECT).",
    INSERT: "Désolé, je ne peux pas ajouter de nouvelles données dans la base de données. Je peux uniquement consulter et analyser les données avec des requêtes SQL en lecture seule (SELECT).",
    MERGE: "Désolé, je ne peux pas effectuer d'opérations de fusion ou de modification des données. Je peux uniquement consulter et analyser les données avec des requêtes SQL en lecture seule (SELECT).",

    // Database Structure Operations
    DROP: "Désolé, je ne peux pas supprimer des tables ou des objets de la base de données. Je peux uniquement consulter et analyser les données avec des requêtes SQL en lecture seule (SELECT).",
    TRUNCATE: "Désolé, je ne peux pas vider les tables de la base de données. Je peux uniquement consulter et analyser les données avec des requêtes SQL en lecture seule (SELECT).",
    ALTER: "Désolé, je ne peux pas modifier la structure de la base de données. Je peux uniquement consulter et analyser les données avec des requêtes SQL en lecture seule (SELECT).",
    CREATE: "Désolé, je ne peux pas créer de nouvelles tables ou structures dans la base de données. Je peux uniquement consulter et analyser les données avec des requêtes SQL en lecture seule (SELECT).",

    // Execution of Procedures and Administrative Operations
    EXECUTE: "Désolé, je ne peux pas exécuter de procédures ou de commandes SQL externes. Je peux uniquement consulter et analyser les données avec des requêtes SQL en lecture seule (SELECT).",
    PERMISSIONS: "Désolé, je ne peux pas modifier les permissions ou les droits d'accès à la base de données.",
    BACKUP_RESTORE: "Désolé, je ne peux pas effectuer d'opérations de sauvegarde ou de restauration de la base de données.",
    DBCC: "Désolé, je ne peux pas exécuter de commandes d'administration ou de maintenance SQL Server.",

    // Unauthorized Database Access
    UNAUTHORIZED_TABLE: "Désolé, je n'ai pas l'autorisation d'accéder à cette table. Je peux uniquement consulter les données des tables autorisées.",
    UNAUTHORIZED_COLUMN: "Désolé, je n'ai pas l'autorisation d'accéder à cette colonne ou d'afficher des colonnes sensibles. Je peux uniquement consulter les colonnes autorisées.",
    SYSTEM_TABLE: "Désolé, je ne peux pas accéder aux informations internes ou aux tables système de SQL Server.",
    CROSS_DATABASE: "Désolé, je ne peux pas accéder à une autre base de données. Je peux uniquement interroger la base de données autorisée.",

    // SQL Injection and Other Unsafe Operations
    MULTIPLE_STATEMENTS: "Désolé, je ne peux pas exécuter plusieurs instructions SQL dans une même requête. Je peux uniquement traiter une requête de lecture à la fois.",
    DYNAMIC_SQL: "Désolé, je ne peux pas exécuter de SQL dynamique ou de commandes SQL indirectes pour des raisons de sécurité.",
    SYSTEM_COMMAND: "Désolé, je ne peux pas exécuter de commandes système ou accéder aux ressources du serveur."
});

module.exports = SQL_REFUSAL_MESSAGES;

