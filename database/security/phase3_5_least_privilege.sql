/*
================================================================================
Chat2SQL — Phase 3.5: SQL Server Least-Privilege Hardening Script
================================================================================
Target Database : Chat2SQL_Data
Target Principal: chat2sql_reader
Target Schema   : dbo

Instructions for DBA / User:
  1. Review this script carefully before running.
  2. Connect to SQL Server in SSMS using an authorized administrator account
     (avoid using `sa` if a named admin/DBA account is available).
  3. Execute this script manually against [Chat2SQL_Data].
  4. Then run `verify_phase3_5_permissions.sql` to verify effective permissions.

What this script does:
  - Preserves CONNECT permission on [Chat2SQL_Data] for [chat2sql_reader].
  - Removes [chat2sql_reader] from the overly broad [db_datareader] role
    (if currently a member).
  - Grants SELECT ONLY on the 12 application-whitelisted tables in [dbo].
  - Does NOT grant INSERT, UPDATE, DELETE, EXECUTE, ALTER, CONTROL, or admin roles.
  - Does NOT modify any other database users or roles.
================================================================================
*/

USE [Chat2SQL_Data];
GO

SET NOCOUNT ON;
GO

BEGIN TRY
    BEGIN TRANSACTION;

    -- 1. Ensure the target database user exists
    IF NOT EXISTS (
        SELECT 1
        FROM sys.database_principals
        WHERE name = N'chat2sql_reader'
          AND type IN (N'S', N'U', N'E', N'X')
    )
    BEGIN
        THROW 50001, 'Database user [chat2sql_reader] does not exist in [Chat2SQL_Data]. Aborting.', 1;
    END

    -- 2. Preserve required database CONNECT permission
    GRANT CONNECT TO [chat2sql_reader];

    -- 3. Remove [chat2sql_reader] from [db_datareader] if currently assigned
    IF IS_ROLEMEMBER(N'db_datareader', N'chat2sql_reader') = 1
    BEGIN
        ALTER ROLE [db_datareader] DROP MEMBER [chat2sql_reader];
        PRINT 'Removed [chat2sql_reader] from role [db_datareader].';
    END
    ELSE
    BEGIN
        PRINT '[chat2sql_reader] is already NOT a member of [db_datareader].';
    END

    -- 4. Grant SELECT strictly on the 12 authorized dbo tables
    GRANT SELECT ON [dbo].[DimCustomer]           TO [chat2sql_reader];
    GRANT SELECT ON [dbo].[DimDate]               TO [chat2sql_reader];
    GRANT SELECT ON [dbo].[DimProduct]            TO [chat2sql_reader];
    GRANT SELECT ON [dbo].[DimProductSubcategory] TO [chat2sql_reader];
    GRANT SELECT ON [dbo].[DimProductCategory]    TO [chat2sql_reader];
    GRANT SELECT ON [dbo].[DimSalesTerritory]     TO [chat2sql_reader];
    GRANT SELECT ON [dbo].[FactInternetSales]     TO [chat2sql_reader];
    GRANT SELECT ON [dbo].[DimGeography]          TO [chat2sql_reader];
    GRANT SELECT ON [dbo].[DimCurrency]           TO [chat2sql_reader];
    GRANT SELECT ON [dbo].[DimPromotion]          TO [chat2sql_reader];
    GRANT SELECT ON [dbo].[DimReseller]           TO [chat2sql_reader];
    GRANT SELECT ON [dbo].[FactResellerSales]     TO [chat2sql_reader];

    COMMIT TRANSACTION;
    PRINT 'Phase 3.5 least-privilege grants applied cleanly to [chat2sql_reader].';
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;

    PRINT 'Error applying Phase 3.5 permissions. Transaction rolled back.';
    THROW;
END CATCH;
GO

/* ============================================================================
   Post-Change Permission Inspection for [chat2sql_reader]
   ============================================================================ */

-- A. Current role memberships of [chat2sql_reader] (expected: 0 rows / no db_datareader or admin roles)
SELECT
    dp.name AS DatabasePrincipal,
    rp.name AS DatabaseRole
FROM sys.database_role_members drm
INNER JOIN sys.database_principals dp ON drm.member_principal_id = dp.principal_id
INNER JOIN sys.database_principals rp ON drm.role_principal_id = rp.principal_id
WHERE dp.name = N'chat2sql_reader'
ORDER BY rp.name;
GO

-- B. Explicit database and object permissions assigned to [chat2sql_reader]
SELECT
    dp.name AS PrincipalName,
    perm.class_desc AS PermissionClass,
    OBJECT_SCHEMA_NAME(perm.major_id) AS SchemaName,
    OBJECT_NAME(perm.major_id) AS ObjectName,
    perm.permission_name AS PermissionName,
    perm.state_desc AS PermissionState
FROM sys.database_permissions perm
INNER JOIN sys.database_principals dp ON perm.grantee_principal_id = dp.principal_id
WHERE dp.name = N'chat2sql_reader'
ORDER BY perm.class_desc, SchemaName, ObjectName, perm.permission_name;
GO

-- C. Effective permissions test under [chat2sql_reader] execution context
EXECUTE AS USER = N'chat2sql_reader';
SELECT
    t.name AS TableName,
    p.permission_name AS EffectivePermission
FROM (VALUES
    (N'dbo.DimCustomer'),
    (N'dbo.DimDate'),
    (N'dbo.DimProduct'),
    (N'dbo.DimProductSubcategory'),
    (N'dbo.DimProductCategory'),
    (N'dbo.DimSalesTerritory'),
    (N'dbo.FactInternetSales'),
    (N'dbo.DimGeography'),
    (N'dbo.DimCurrency'),
    (N'dbo.DimPromotion'),
    (N'dbo.DimReseller'),
    (N'dbo.FactResellerSales'),
    (N'dbo.DimEmployee'),
    (N'dbo.DimAccount')
) AS t(name)
OUTER APPLY fn_my_permissions(t.name, N'OBJECT') AS p
ORDER BY t.name, p.permission_name;
REVERT;
GO

