import { Prisma } from '@prisma/client';
import {
    isDeniedRecipeTable,
    isPersonalRecipeTable,
    scanRecipeTableRefs,
    type RecipeTableRefs,
} from './recipe-sql';

/**
 * Derives who may run a recipe from the Prisma models its SQL reads. The
 * model's own requiredResource and sensitivity never decide access, and any
 * table this map does not know fails closed.
 */

export type RecipeAccessSensitivity = 'normal' | 'financial';

export type RecipeAccess =
    | {
          ok: true;
          resources: string[];
          sensitivity: RecipeAccessSensitivity;
      }
    | { ok: false; reason: string };

type ResourceVerdict = {
    kind: 'resource';
    resource: string;
    financial: boolean;
};
type BlockedVerdict = { kind: 'blocked'; reason: string };
type TableVerdict = ResourceVerdict | BlockedVerdict | { kind: 'label' };

type TableRule = {
    pattern: RegExp;
    resource: string;
    financial: boolean;
};

/** Business tables grouped by the menu that owns them. First match wins. */
const TABLE_RULES: readonly TableRule[] = [
    // costPerHour is machine cost (HPP), so treat the table as financial.
    { pattern: /^Machine$/, resource: '/production/orders', financial: true },
    {
        pattern:
            /^(Invoice|InvoicePriceAdjustment|Payment|CustomerCreditNote|CustomerCreditApplication|CollectionActivity|SalesRemittance\w*)$/,
        resource: '/finance/aging',
        financial: true,
    },
    {
        pattern:
            /^(PurchaseInvoice|PurchasePayment|PurchaseRemittance\w*|PurchasePriceCorrection)$/,
        resource: '/finance/invoices/purchase',
        financial: true,
    },
    {
        pattern:
            /^(JournalEntry|JournalLine|Account|FiscalPeriod|CostHistory)$/,
        resource: '/finance',
        financial: true,
    },
    {
        pattern:
            /^(SalesOrder|SalesOrderItem|SalesQuotation\w*|SalesReturn\w*)$/,
        resource: '/sales/orders',
        financial: true,
    },
    {
        pattern: /^DeliveryOrder\w*$/,
        resource: '/sales/deliveries',
        financial: false,
    },
    {
        pattern:
            /^(PurchaseOrder|PurchaseOrderItem|PurchaseRequest\w*|PurchaseReturn\w*|GoodsReceipt\w*)$/,
        resource: '/purchasing/orders',
        financial: true,
    },
    {
        pattern:
            /^(Inventory|StockMovement|Batch|StockOpname\w*|StockReservation)$/,
        resource: '/warehouse/inventory',
        financial: false,
    },
    {
        pattern: /^(Production\w*|Bom|BomItem|MaterialIssue|ScrapRecord)$/,
        resource: '/production/orders',
        financial: false,
    },
];

/** Master-data tables: allowed beside a resource table, grant no resource alone. */
const LABEL_TABLES = /^(Customer|Supplier|Product|ProductVariant|Location)$/;

const MODELS = Prisma.dmmf.datamodel.models;
const MODEL_BY_TABLE = new Map<string, string>(
    MODELS.map((model) => [model.dbName ?? model.name, model.name]),
);
/** Snake_case table names: readable unquoted, so a bare word match is enough. */
const SNAKE_CASE_TABLES = [
    ...MODELS.flatMap((model) =>
        model.dbName && model.dbName !== model.name ? [model.dbName] : [],
    ),
    '_prisma_migrations',
];

function denied(reason: string) {
    return { ok: false as const, reason };
}

function isResourceVerdict(verdict: TableVerdict): verdict is ResourceVerdict {
    return verdict.kind === 'resource';
}

function isBlockedVerdict(verdict: TableVerdict): verdict is BlockedVerdict {
    return verdict.kind === 'blocked';
}

function classifyModel(name: string): TableVerdict {
    if (isDeniedRecipeTable(name) || isPersonalRecipeTable(name)) {
        return {
            kind: 'blocked',
            reason: `tabel ${name} berisi data terbatas`,
        };
    }
    if (LABEL_TABLES.test(name)) return { kind: 'label' };
    const rule = TABLE_RULES.find((candidate) => candidate.pattern.test(name));
    if (!rule) {
        return {
            kind: 'blocked',
            reason: `tabel ${name} belum dipetakan ke resource`,
        };
    }
    return {
        kind: 'resource',
        resource: rule.resource,
        financial: rule.financial,
    };
}

/** Quoted identifiers that name a Prisma model; other quoted names are columns. */
function modelNamesOf(identifiers: string[]): string[] {
    const names = identifiers
        .map((identifier) => MODEL_BY_TABLE.get(identifier))
        .filter((name): name is string => name !== undefined);
    return [...new Set(names)];
}

function findUnquotedTableRef(refs: RecipeTableRefs): string | undefined {
    return (
        refs.unquotedRelations[0] ??
        refs.unquotedWords.find((word) => SNAKE_CASE_TABLES.includes(word))
    );
}

export function deriveRecipeAccess(sql: string): RecipeAccess {
    const refs = scanRecipeTableRefs(sql);
    if (refs.issues.length > 0)
        return denied('SQL tidak bisa dipindai dengan aman');
    const unquoted = findUnquotedTableRef(refs);
    if (unquoted) {
        return denied(`tabel "${unquoted}" harus ditulis dengan kutip ganda`);
    }
    const verdicts = modelNamesOf(refs.quoted).map(classifyModel);
    const blocked = verdicts.find(isBlockedVerdict);
    if (blocked) return denied(blocked.reason);
    const resourced = verdicts.filter(isResourceVerdict);
    if (resourced.length === 0) {
        return denied('tidak ada tabel yang memetakan ke resource');
    }
    return {
        ok: true,
        resources: [
            ...new Set(resourced.map((verdict) => verdict.resource)),
        ].sort(),
        sensitivity: resourced.some((verdict) => verdict.financial)
            ? 'financial'
            : 'normal',
    };
}
