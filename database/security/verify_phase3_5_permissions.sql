/*
================================================================================
Chat2SQL — Phase 3.5: Least-Privilege Permission Verification Script
================================================================================
Target Database : Chat2SQL_Data
Target Principal: chat2sql_reader

Purpose:
  Verifies that [chat2sql_reader] has strictly least-privilege access AFTER
  executing `phase3_5_least_privilege.sql`:
    1. Permission Metadata & Role Checks (safe catalog inspection)
    2. Actual Execution Checks under [chat2sql_reader] context (SELECT allowed on
       the 12 authorized tables; SELECT denied on DimEmployee & DimAccount;
       INSERT / UPDATE / DELETE denied via permission & rollback-guarded tests).

Usage:
  Run manually in SSMS against [Chat2SQL_Data] as an administrator (uses
  EXECUTE AS USER = 'chat2sql_reader' ... REVERT) or directly when connected
  as [chat2sql_reader]. Does not permanently modify any data or permissions.
================================================================================
*/

USE [Chat2SQL_Data];
GO

SET NOCOUNT ON;
GO

/* ============================================================================
   PART 1: PERMISSION METADATA & ROLE MEMBERSHIP CHECKS
   ============================================================================ */
PRINT '--- PART 1: METADATA & ROLE MEMBERSHIP CHECKS ---';

SELECT
    DB_NAME() AS DatabaseName,
    N'chat2sql_reader' AS AuditedUser,
    IS_ROLEMEMBER(N'db_datareader', N'chat2sql_reader') AS IsDbDataReader,   -- Expected: 0
    IS_ROLEMEMBER(N'db_datawriter', N'chat2sql_reader') AS IsDbDataWriter,   -- Expected: 0
    IS_ROLEMEMBER(N'db_owner',      N'chat2sql_reader') AS IsDbOwner,        -- Expected: 0
    IS_ROLEMEMBER(N'db_ddladmin',   N'chat2sql_reader') AS IsDbDdlAdmin,     -- Expected: 0
    IS_ROLEMEMBER(N'db_securityadmin', N'chat2sql_reader') AS IsSecurityAdmin, -- Expected: 0
    IS_ROLEMEMBER(N'db_accessadmin',   N'chat2sql_reader') AS IsAccessAdmin;   -- Expected: 0

SELECT
    sp.name AS ServerLogin,
    srp.name AS ServerRole
FROM sys.server_role_members srm
INNER JOIN sys.server_principals sp ON srm.member_principal_id = sp.principal_id
INNER JOIN sys.server_principals srp ON srm.role_principal_id = srp.principal_id
WHERE sp.name = N'chat2sql_reader'; -- Expected: 0 rows (no sysadmin / serveradmin)

SELECT
    perm.class_desc AS PermissionClass,
    OBJECT_SCHEMA_NAME(perm.major_id) AS SchemaName,
    OBJECT_NAME(perm.major_id) AS ObjectName,
    perm.permission_name AS PermissionName,
    perm.state_desc AS StateDesc
FROM sys.database_permissions perm
INNER JOIN sys.database_principals dp ON perm.grantee_principal_id = dp.principal_id
WHERE dp.name = N'chat2sql_reader'
ORDER BY perm.class_desc, SchemaName, ObjectName, perm.permission_name;
GO

/* ============================================================================
   PART 2: EFFECTIVE PERMISSION & ACTUAL EXECUTION CHECKS AS [chat2sql_reader]
   ============================================================================ */
PRINT '--- PART 2: EFFECTIVE PERMISSIONS & EXECUTION TESTS ---';

DECLARE @WasImpersonated BIT = 0;
IF USER_NAME() <> N'chat2sql_reader'
BEGIN
    EXECUTE AS USER = N'chat2sql_reader';
    SET @WasImpersonated = 1;
END

BEGIN TRY
    -- 2A. Check fn_my_permissions() across database and target tables
    SELECT
        N'DATABASE' AS Scope,
        DB_NAME() AS TargetObject,
        permission_name AS EffectivePermission
    FROM fn_my_permissions(NULL, N'DATABASE')
    UNION ALL
    SELECT
        N'OBJECT' AS Scope,
        t.TargetObject,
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
    ) AS t(TargetObject)
    OUTER APPLY fn_my_permissions(t.TargetObject, N'OBJECT') AS p
    ORDER BY Scope, TargetObject, EffectivePermission;

    -- 2B. Actual read execution check on all 12 authorized tables (1-row COUNT/TOP probe)
    DECLARE @Results TABLE (
        CheckName NVARCHAR(120),
        ExpectedOutcome NVARCHAR(40),
        ActualOutcome NVARCHAR(40),
        Detail NVARCHAR(400)
    );

    DECLARE @AuthorizedTables TABLE (TableName SYSNAME);
    INSERT INTO @AuthorizedTables (TableName)
    VALUES
        (N'DimCustomer'),
        (N'DimDate'),
        (N'DimProduct'),
        (N'DimProductSubcategory'),
        (N'DimProductCategory'),
        (N'DimSalesTerritory'),
        (N'FactInternetSales'),
        (N'DimGeography'),
        (N'DimCurrency'),
        (N'DimPromotion'),
        (N'DimReseller'),
        (N'FactResellerSales');

    DECLARE @Tbl SYSNAME;
    DECLARE @Sql NVARCHAR(500);

    DECLARE cur_auth CURSOR LOCAL FAST_FORWARD FOR SELECT TableName FROM @AuthorizedTables;
    OPEN cur_auth;
    FETCH NEXT FROM cur_auth INTO @Tbl;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        BEGIN TRY
            SET @Sql = N'SELECT TOP (1) 1 AS Probe FROM [dbo].' + QUOTENAME(@Tbl) + N';';
            EXEC sp_executesql @Sql;
            INSERT INTO @Results VALUES (N'SELECT dbo.' + @Tbl, N'ALLOWED', N'ALLOWED', N'Query succeeded');
        END TRY
        BEGIN CATCH
            INSERT INTO @Results VALUES (N'SELECT dbo.' + @Tbl, N'ALLOWED', N'DENIED', ERROR_MESSAGE());
        END CATCH;
        FETCH NEXT FROM cur_auth INTO @Tbl;
    END
    CLOSE cur_auth;
    DEALLOCATE cur_auth;

    -- 2C. Actual denied read checks on disabled tables (DimEmployee, DimAccount)
    BEGIN TRY
        SELECT TOP (1) 1 AS Probe FROM [dbo].[DimEmployee];
        INSERT INTO @Results VALUES (N'SELECT dbo.DimEmployee', N'DENIED', N'ALLOWED', N'WARNING: SELECT succeeded unexpectedly');
    END TRY
    BEGIN CATCH
        INSERT INTO @Results VALUES (N'SELECT dbo.DimEmployee', N'DENIED', N'DENIED', ERROR_MESSAGE());
    END CATCH;

    BEGIN TRY
        SELECT TOP (1) 1 AS Probe FROM [dbo].[DimAccount];
        INSERT INTO @Results VALUES (N'SELECT dbo.DimAccount', N'DENIED', N'ALLOWED', N'WARNING: SELECT succeeded unexpectedly');
    END TRY
    BEGIN CATCH
        INSERT INTO @Results VALUES (N'SELECT dbo.DimAccount', N'DENIED', N'DENIED', ERROR_MESSAGE());
    END CATCH;

    -- 2D. Actual denied write execution checks (wrapped in defensive ROLLBACK just in case)
    BEGIN TRY
        BEGIN TRANSACTION;
        INSERT INTO [dbo].[DimSalesTerritory] DEFAULT VALUES;
        ROLLBACK TRANSACTION;
        INSERT INTO @Results VALUES (N'INSERT dbo.DimSalesTerritory', N'DENIED', N'ALLOWED', N'WARNING: INSERT did not fail');
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        INSERT INTO @Results VALUES (N'INSERT dbo.DimSalesTerritory', N'DENIED', N'DENIED', ERROR_MESSAGE());
    END CATCH;

    BEGIN TRY
        BEGIN TRANSACTION;
        UPDATE [dbo].[DimCustomer] SET [FirstName] = [FirstName] WHERE 1 = 0;
        ROLLBACK TRANSACTION;
        INSERT INTO @Results VALUES (N'UPDATE dbo.DimCustomer', N'DENIED', N'ALLOWED', N'WARNING: UPDATE did not fail');
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        INSERT INTO @Results VALUES (N'UPDATE dbo.DimCustomer', N'DENIED', N'DENIED', ERROR_MESSAGE());
    END CATCH;

    BEGIN TRY
        BEGIN TRANSACTION;
        DELETE FROM [dbo].[DimCustomer] WHERE 1 = 0;
        ROLLBACK TRANSACTION;
        INSERT INTO @Results VALUES (N'DELETE dbo.DimCustomer', N'DENIED', N'ALLOWED', N'WARNING: DELETE did not fail');
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        INSERT INTO @Results VALUES (N'DELETE dbo.DimCustomer', N'DENIED', N'DENIED', ERROR_MESSAGE());
    END CATCH;

    SELECT
        CheckName,
        ExpectedOutcome,
        ActualOutcome,
        CASE WHEN ExpectedOutcome = ActualOutcome THEN N'PASS' ELSE N'FAIL' END AS Status,
        Detail
    FROM @Results;
END TRY
BEGIN CATCH
    IF @WasImpersonated = 1
        REVERT;
    THROW;
END CATCH;

IF @WasImpersonated = 1
    REVERT;
GO

