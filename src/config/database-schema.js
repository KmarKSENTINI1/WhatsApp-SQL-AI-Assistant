/**
 * Centralized table and column access-control configuration for Chat2SQL.
 * Default-deny policy: only tables with `enabled: true` and columns listed
 * in `allowedColumns` are exposed to the LLM and permitted by SQLValidator.
 */
const SCHEMA_ACCESS_CONFIG = {
    // =========================================================================
    // EXISTING 7 AUTHORIZED TABLES (with sensitive/binary columns restricted)
    // =========================================================================
    DimCustomer: {
        enabled: true,
        description: 'Individual retail customers (demographic and purchasing attributes; PII excluded).',
        allowSelectAll: false,
        restrictedColumns: [
            'EmailAddress', 'Phone', 'AddressLine1', 'AddressLine2',
            'BirthDate', 'YearlyIncome', 'Title', 'MiddleName', 'Suffix', 'NameStyle'
        ],
        allowedColumns: [
            { name: 'CustomerKey', description: 'Primary key of the customer' },
            { name: 'GeographyKey', description: 'Foreign key to DimGeography' },
            { name: 'CustomerAlternateKey', description: 'Business customer identifier' },
            { name: 'FirstName', description: 'Customer first name' },
            { name: 'LastName', description: 'Customer last name' },
            { name: 'MaritalStatus', description: 'Marital status code (M/S)' },
            { name: 'Gender', description: 'Gender code (M/F)' },
            { name: 'TotalChildren', description: 'Total number of children' },
            { name: 'NumberChildrenAtHome', description: 'Number of children living at home' },
            { name: 'EnglishEducation', description: 'Education level in English' },
            { name: 'FrenchEducation', description: 'Education level in French' },
            { name: 'EnglishOccupation', description: 'Occupation category in English' },
            { name: 'FrenchOccupation', description: 'Occupation category in French' },
            { name: 'HouseOwnerFlag', description: 'Whether customer owns a house (1/0)' },
            { name: 'NumberCarsOwned', description: 'Number of cars owned' },
            { name: 'DateFirstPurchase', description: 'Date of first purchase' },
            { name: 'CommuteDistance', description: 'Commute distance bucket' }
        ]
    },

    DimDate: {
        enabled: true,
        description: 'Calendar and fiscal date dimension for time-series analysis.',
        allowSelectAll: false,
        restrictedColumns: [
            'SpanishDayNameOfWeek', 'SpanishMonthName'
        ],
        allowedColumns: [
            { name: 'DateKey', description: 'Primary key (YYYYMMDD integer)' },
            { name: 'FullDateAlternateKey', description: 'Calendar date' },
            { name: 'DayNumberOfWeek', description: 'Day of week (1-7)' },
            { name: 'EnglishDayNameOfWeek', description: 'Weekday name in English' },
            { name: 'FrenchDayNameOfWeek', description: 'Weekday name in French' },
            { name: 'DayNumberOfMonth', description: 'Day of month (1-31)' },
            { name: 'DayNumberOfYear', description: 'Day of year (1-366)' },
            { name: 'WeekNumberOfYear', description: 'Week number of year' },
            { name: 'EnglishMonthName', description: 'Month name in English' },
            { name: 'FrenchMonthName', description: 'Month name in French' },
            { name: 'MonthNumberOfYear', description: 'Month number (1-12)' },
            { name: 'CalendarQuarter', description: 'Calendar quarter (1-4)' },
            { name: 'CalendarYear', description: 'Calendar year (e.g. 2011, 2012)' },
            { name: 'CalendarSemester', description: 'Calendar semester (1-2)' },
            { name: 'FiscalQuarter', description: 'Fiscal quarter (1-4)' },
            { name: 'FiscalYear', description: 'Fiscal year' },
            { name: 'FiscalSemester', description: 'Fiscal semester (1-2)' }
        ]
    },

    DimProduct: {
        enabled: true,
        description: 'Product catalog with pricing, cost, size, color, and category linkage.',
        allowSelectAll: false,
        restrictedColumns: [
            'LargePhoto', 'SpanishProductName', 'ChineseDescription', 'ArabicDescription',
            'HebrewDescription', 'ThaiDescription', 'GermanDescription',
            'JapaneseDescription', 'TurkishDescription'
        ],
        allowedColumns: [
            { name: 'ProductKey', description: 'Primary key of the product' },
            { name: 'ProductAlternateKey', description: 'SKU / product alternate code' },
            { name: 'ProductSubcategoryKey', description: 'Foreign key to DimProductSubcategory' },
            { name: 'WeightUnitMeasureCode', description: 'Weight unit code' },
            { name: 'SizeUnitMeasureCode', description: 'Size unit code' },
            { name: 'EnglishProductName', description: 'Product name in English' },
            { name: 'FrenchProductName', description: 'Product name in French' },
            { name: 'StandardCost', description: 'Standard manufacturing cost' },
            { name: 'FinishedGoodsFlag', description: 'Whether product is a finished good' },
            { name: 'Color', description: 'Product color' },
            { name: 'SafetyStockLevel', description: 'Minimum safety stock level' },
            { name: 'ReorderPoint', description: 'Inventory reorder threshold' },
            { name: 'ListPrice', description: 'Catalog list price' },
            { name: 'Size', description: 'Product size' },
            { name: 'SizeRange', description: 'Size range category' },
            { name: 'Weight', description: 'Product weight' },
            { name: 'DaysToManufacture', description: 'Manufacturing lead time in days' },
            { name: 'ProductLine', description: 'Product line code (R/M/T/S)' },
            { name: 'DealerPrice', description: 'Dealer wholesale price' },
            { name: 'Class', description: 'Product class (H/M/L)' },
            { name: 'Style', description: 'Product style (W/M/U)' },
            { name: 'ModelName', description: 'Product model name' },
            { name: 'EnglishDescription', description: 'Product description in English' },
            { name: 'FrenchDescription', description: 'Product description in French' },
            { name: 'StartDate', description: 'Product availability start date' },
            { name: 'EndDate', description: 'Product availability end date' },
            { name: 'Status', description: 'Product lifecycle status' }
        ]
    },

    DimProductSubcategory: {
        enabled: true,
        description: 'Product subcategories linking products to top-level categories.',
        allowSelectAll: false,
        restrictedColumns: ['SpanishProductSubcategoryName'],
        allowedColumns: [
            { name: 'ProductSubcategoryKey', description: 'Primary key of the subcategory' },
            { name: 'ProductSubcategoryAlternateKey', description: 'Alternate subcategory code' },
            { name: 'EnglishProductSubcategoryName', description: 'Subcategory name in English' },
            { name: 'FrenchProductSubcategoryName', description: 'Subcategory name in French' },
            { name: 'ProductCategoryKey', description: 'Foreign key to DimProductCategory' }
        ]
    },

    DimProductCategory: {
        enabled: true,
        description: 'Top-level product categories (Bikes, Components, Clothing, Accessories).',
        allowSelectAll: false,
        restrictedColumns: ['SpanishProductCategoryName'],
        allowedColumns: [
            { name: 'ProductCategoryKey', description: 'Primary key of the category' },
            { name: 'ProductCategoryAlternateKey', description: 'Alternate category code' },
            { name: 'EnglishProductCategoryName', description: 'Category name in English' },
            { name: 'FrenchProductCategoryName', description: 'Category name in French' }
        ]
    },

    DimSalesTerritory: {
        enabled: true,
        description: 'Sales territories, countries, and geographic groups.',
        allowSelectAll: false,
        restrictedColumns: ['SalesTerritoryImage'],
        allowedColumns: [
            { name: 'SalesTerritoryKey', description: 'Primary key of the sales territory' },
            { name: 'SalesTerritoryAlternateKey', description: 'Alternate territory key' },
            { name: 'SalesTerritoryRegion', description: 'Territory region name (e.g. Southwest, France)' },
            { name: 'SalesTerritoryCountry', description: 'Country name (e.g. United States, France)' },
            { name: 'SalesTerritoryGroup', description: 'Macro region group (North America, Europe, Pacific)' }
        ]
    },

    FactInternetSales: {
        enabled: true,
        description: 'Online B2C sales transactions by product, customer, territory, currency, promotion, and date.',
        allowSelectAll: false,
        restrictedColumns: ['CarrierTrackingNumber', 'CustomerPONumber'],
        allowedColumns: [
            { name: 'ProductKey', description: 'Foreign key to DimProduct' },
            { name: 'OrderDateKey', description: 'Foreign key to DimDate (order date)' },
            { name: 'DueDateKey', description: 'Foreign key to DimDate (due date)' },
            { name: 'ShipDateKey', description: 'Foreign key to DimDate (ship date)' },
            { name: 'CustomerKey', description: 'Foreign key to DimCustomer' },
            { name: 'PromotionKey', description: 'Foreign key to DimPromotion' },
            { name: 'CurrencyKey', description: 'Foreign key to DimCurrency' },
            { name: 'SalesTerritoryKey', description: 'Foreign key to DimSalesTerritory' },
            { name: 'SalesOrderNumber', description: 'Sales order identifier' },
            { name: 'SalesOrderLineNumber', description: 'Line number within the order' },
            { name: 'RevisionNumber', description: 'Order revision number' },
            { name: 'OrderQuantity', description: 'Units ordered' },
            { name: 'UnitPrice', description: 'Selling price per unit' },
            { name: 'ExtendedAmount', description: 'Extended line amount' },
            { name: 'UnitPriceDiscountPct', description: 'Discount percentage' },
            { name: 'DiscountAmount', description: 'Discount dollar amount' },
            { name: 'ProductStandardCost', description: 'Unit standard cost' },
            { name: 'TotalProductCost', description: 'Total line product cost' },
            { name: 'SalesAmount', description: 'Total line revenue amount' },
            { name: 'TaxAmt', description: 'Tax amount' },
            { name: 'Freight', description: 'Shipping freight cost' },
            { name: 'OrderDate', description: 'Order datetime' },
            { name: 'DueDate', description: 'Due datetime' },
            { name: 'ShipDate', description: 'Shipment datetime' }
        ]
    },

    // =========================================================================
    // NEWLY EVALUATED PROPOSED BUSINESS TABLES
    // =========================================================================
    DimGeography: {
        enabled: true,
        description: 'City, state/province, and country dimension for customers and resellers (IP and postal codes excluded).',
        allowSelectAll: false,
        restrictedColumns: ['PostalCode', 'IpAddressLocator', 'SpanishCountryRegionName'],
        allowedColumns: [
            { name: 'GeographyKey', description: 'Primary key of the geography record' },
            { name: 'City', description: 'City name' },
            { name: 'StateProvinceCode', description: 'State or province code' },
            { name: 'StateProvinceName', description: 'State or province full name' },
            { name: 'CountryRegionCode', description: 'ISO country/region code' },
            { name: 'EnglishCountryRegionName', description: 'Country/region name in English' },
            { name: 'FrenchCountryRegionName', description: 'Country/region name in French' },
            { name: 'SalesTerritoryKey', description: 'Foreign key to DimSalesTerritory' }
        ]
    },

    DimCurrency: {
        enabled: true,
        description: 'Transaction currencies used in internet and reseller sales.',
        allowSelectAll: true,
        restrictedColumns: [],
        allowedColumns: [
            { name: 'CurrencyKey', description: 'Primary key of the currency' },
            { name: 'CurrencyAlternateKey', description: 'ISO 3-letter currency code (e.g. USD, EUR)' },
            { name: 'CurrencyName', description: 'Currency full name' }
        ]
    },

    DimPromotion: {
        enabled: true,
        description: 'Marketing promotions and discount campaigns.',
        allowSelectAll: false,
        restrictedColumns: ['SpanishPromotionName', 'SpanishPromotionType', 'SpanishPromotionCategory'],
        allowedColumns: [
            { name: 'PromotionKey', description: 'Primary key of the promotion' },
            { name: 'PromotionAlternateKey', description: 'Alternate promotion identifier' },
            { name: 'EnglishPromotionName', description: 'Promotion name in English' },
            { name: 'FrenchPromotionName', description: 'Promotion name in French' },
            { name: 'DiscountPct', description: 'Discount percentage' },
            { name: 'EnglishPromotionType', description: 'Promotion type in English' },
            { name: 'FrenchPromotionType', description: 'Promotion type in French' },
            { name: 'EnglishPromotionCategory', description: 'Promotion category in English' },
            { name: 'FrenchPromotionCategory', description: 'Promotion category in French' },
            { name: 'StartDate', description: 'Promotion start date' },
            { name: 'EndDate', description: 'Promotion end date' },
            { name: 'MinQty', description: 'Minimum qualifying order quantity' },
            { name: 'MaxQty', description: 'Maximum qualifying order quantity' }
        ]
    },

    DimReseller: {
        enabled: true,
        description: 'B2B reseller partners (banking, payment, phone, and street address columns excluded).',
        allowSelectAll: false,
        restrictedColumns: [
            'Phone', 'AddressLine1', 'AddressLine2',
            'BankName', 'MinPaymentType', 'MinPaymentAmount'
        ],
        allowedColumns: [
            { name: 'ResellerKey', description: 'Primary key of the reseller' },
            { name: 'GeographyKey', description: 'Foreign key to DimGeography' },
            { name: 'ResellerAlternateKey', description: 'Business reseller identifier' },
            { name: 'BusinessType', description: 'Reseller business type (Warehouse, Value Added Reseller, Specialty Bike Shop)' },
            { name: 'ResellerName', description: 'Reseller company name' },
            { name: 'NumberEmployees', description: 'Number of employees at the reseller' },
            { name: 'OrderFrequency', description: 'Order frequency code (A/S/Q)' },
            { name: 'OrderMonth', description: 'Typical order month' },
            { name: 'FirstOrderYear', description: 'Year of first order' },
            { name: 'LastOrderYear', description: 'Year of most recent order' },
            { name: 'ProductLine', description: 'Primary product line' },
            { name: 'AnnualSales', description: 'Reseller annual sales volume' },
            { name: 'AnnualRevenue', description: 'Reseller annual revenue' },
            { name: 'YearOpened', description: 'Year reseller opened' }
        ]
    },

    FactResellerSales: {
        enabled: true,
        description: 'B2B reseller sales transactions by product, reseller, territory, promotion, currency, and date.',
        allowSelectAll: false,
        restrictedColumns: ['EmployeeKey', 'CarrierTrackingNumber', 'CustomerPONumber'],
        allowedColumns: [
            { name: 'ProductKey', description: 'Foreign key to DimProduct' },
            { name: 'OrderDateKey', description: 'Foreign key to DimDate (order date)' },
            { name: 'DueDateKey', description: 'Foreign key to DimDate (due date)' },
            { name: 'ShipDateKey', description: 'Foreign key to DimDate (ship date)' },
            { name: 'ResellerKey', description: 'Foreign key to DimReseller' },
            { name: 'PromotionKey', description: 'Foreign key to DimPromotion' },
            { name: 'CurrencyKey', description: 'Foreign key to DimCurrency' },
            { name: 'SalesTerritoryKey', description: 'Foreign key to DimSalesTerritory' },
            { name: 'SalesOrderNumber', description: 'Reseller sales order identifier' },
            { name: 'SalesOrderLineNumber', description: 'Line number within the order' },
            { name: 'RevisionNumber', description: 'Order revision number' },
            { name: 'OrderQuantity', description: 'Units ordered' },
            { name: 'UnitPrice', description: 'Selling price per unit' },
            { name: 'ExtendedAmount', description: 'Extended line amount' },
            { name: 'UnitPriceDiscountPct', description: 'Discount percentage' },
            { name: 'DiscountAmount', description: 'Discount dollar amount' },
            { name: 'ProductStandardCost', description: 'Unit standard cost' },
            { name: 'TotalProductCost', description: 'Total line product cost' },
            { name: 'SalesAmount', description: 'Total line revenue amount' },
            { name: 'TaxAmt', description: 'Tax amount' },
            { name: 'Freight', description: 'Shipping freight cost' },
            { name: 'OrderDate', description: 'Order datetime' },
            { name: 'DueDate', description: 'Due datetime' },
            { name: 'ShipDate', description: 'Shipment datetime' }
        ]
    },

    // =========================================================================
    // DISABLED PROPOSED TABLES (sensitive HR / internal accounting)
    // =========================================================================
    DimEmployee: {
        enabled: false,
        description: 'DISABLED: Contains sensitive HR PII, national IDs, emergency contacts, salaries, and login IDs.',
        allowSelectAll: false,
        restrictedColumns: ['*'],
        allowedColumns: []
    },

    DimAccount: {
        enabled: false,
        description: 'DISABLED: Internal general ledger chart of accounts without an enabled finance fact table.',
        allowSelectAll: false,
        restrictedColumns: ['*'],
        allowedColumns: []
    }
};

// Precomputed lookup indexes for fast default-deny checks
const TABLE_LOOKUP = new Map();
for (const [tableName, cfg] of Object.entries(SCHEMA_ACCESS_CONFIG)) {
    const allowedSet = new Set((cfg.allowedColumns || []).map(c => c.name.toLowerCase()));
    const colDescMap = new Map((cfg.allowedColumns || []).map(c => [c.name.toLowerCase(), c.description || '']));
    TABLE_LOOKUP.set(tableName.toLowerCase(), {
        name: tableName,
        ...cfg,
        allowedSet,
        colDescMap
    });
}

/**
 * Backward-compatible array of currently enabled table names.
 */
const ALLOWED_TABLES = Object.entries(SCHEMA_ACCESS_CONFIG)
    .filter(([, cfg]) => cfg.enabled === true)
    .map(([name]) => name);

function getEnabledTablesConfig() {
    return Object.entries(SCHEMA_ACCESS_CONFIG)
        .filter(([, cfg]) => cfg.enabled === true)
        .map(([name, cfg]) => ({ name, ...cfg }));
}

function getDisabledTableNames() {
    return Object.entries(SCHEMA_ACCESS_CONFIG)
        .filter(([, cfg]) => cfg.enabled !== true)
        .map(([name]) => name);
}

function getTableConfig(tableName) {
    if (!tableName || typeof tableName !== 'string') return null;
    return TABLE_LOOKUP.get(tableName.toLowerCase()) || null;
}

function isTableEnabled(tableName) {
    const cfg = getTableConfig(tableName);
    return Boolean(cfg && cfg.enabled === true);
}

function isColumnAuthorized(tableName, columnName) {
    const cfg = getTableConfig(tableName);
    if (!cfg || cfg.enabled !== true || !columnName || typeof columnName !== 'string') {
        return false;
    }
    return cfg.allowedSet.has(columnName.toLowerCase());
}

function canSelectAllColumns(tableName) {
    const cfg = getTableConfig(tableName);
    return Boolean(cfg && cfg.enabled === true && cfg.allowSelectAll === true);
}

module.exports = {
    SCHEMA_ACCESS_CONFIG,
    ALLOWED_TABLES,
    getEnabledTablesConfig,
    getDisabledTableNames,
    getTableConfig,
    isTableEnabled,
    isColumnAuthorized,
    canSelectAllColumns
};
