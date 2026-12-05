import { Prisma } from '@prisma/client';
import { isDeniedRecipeTable, isPersonalRecipeTable } from './recipe-sql';

/**
 * Compact schema hints for the recipe proposer: table names the model may
 * use, plus column lists for the tables a question most likely needs. Only
 * structure is shared with the model, never data.
 */

const MAX_DETAILED_TABLES = 8;

const KEYWORD_TABLES: [RegExp, string[]][] = [
    [
        /penjualan|jual|sales|\bso\b|omzet|order/,
        ['SalesOrder', 'SalesOrderItem', 'Invoice'],
    ],
    [
        /faktur|invoice|tagihan|piutang|pembayaran|bayar/,
        ['Invoice', 'Payment', 'Customer'],
    ],
    [
        /pembelian|beli|\bpo\b|purchase|hutang|utang/,
        ['PurchaseOrder', 'PurchaseOrderItem', 'PurchaseInvoice', 'Supplier'],
    ],
    [
        /stok|stock|persediaan|gudang|inventory|lokasi/,
        ['Inventory', 'StockMovement', 'ProductVariant', 'Location'],
    ],
    [
        /produksi|spk|output|hasil|work order/,
        ['ProductionOrder', 'ProductionExecution', 'ProductionProcess'],
    ],
    [/mesin|machine|downtime/, ['Machine', 'MachineDowntime']],
    [/affal|scrap|reject|afkir/, ['ScrapRecord', 'ProductionExecution']],
    [/pelanggan|customer|konsumen/, ['Customer']],
    [/pemasok|supplier|vendor/, ['Supplier']],
    [/produk|barang|item|sku/, ['Product', 'ProductVariant']],
    [
        /jurnal|akun|kas|bank|biaya|beban|laba|rugi/,
        ['JournalEntry', 'JournalLine', 'Account'],
    ],
    [
        /kirim|pengiriman|surat jalan|delivery/,
        ['DeliveryOrder', 'DeliveryOrderItem'],
    ],
    [/retur|return/, ['SalesReturn', 'SalesReturnItem', 'PurchaseReturn']],
];

type Model = (typeof Prisma.dmmf.datamodel.models)[number];

function readableModels(): Model[] {
    return Prisma.dmmf.datamodel.models.filter(
        (model) =>
            !isDeniedRecipeTable(model.name) &&
            !model.name.startsWith('Help') &&
            !model.name.startsWith('Telegram'),
    );
}

export function pickRelevantTables(
    question: string,
    available: readonly string[],
): string[] {
    const text = question.toLowerCase();
    const picked = new Set<string>();
    for (const [pattern, tables] of KEYWORD_TABLES) {
        if (pattern.test(text)) tables.forEach((table) => picked.add(table));
    }
    for (const name of available) {
        if (text.includes(name.toLowerCase())) picked.add(name);
    }
    return [...picked]
        .filter((name) => available.includes(name))
        .slice(0, MAX_DETAILED_TABLES);
}

function describeModel(model: Model): string {
    const columns = model.fields
        .filter((field) => field.kind !== 'object')
        .map(
            (field) =>
                `"${field.name}" ${field.type}${field.isList ? '[]' : ''}`,
        )
        .join(', ');
    const personal = isPersonalRecipeTable(model.name)
        ? ' [data HRD: sensitivity personal]'
        : '';
    return `"${model.name}"${personal}: ${columns}`;
}

function describeEnums(models: Model[]): string[] {
    const used = new Set(
        models.flatMap((model) =>
            model.fields.filter((f) => f.kind === 'enum').map((f) => f.type),
        ),
    );
    return Prisma.dmmf.datamodel.enums
        .filter((item) => used.has(item.name))
        .map(
            (item) =>
                `${item.name}: ${item.values.map((value) => value.name).join(', ')}`,
        );
}

export function buildRecipeSchemaContext(question: string): {
    tables: string[];
    detail: string;
} {
    const models = readableModels();
    const names = models.map((model) => model.name);
    const relevant = pickRelevantTables(question, names);
    const detailed = models.filter((model) => relevant.includes(model.name));
    return {
        tables: names,
        detail: [
            ...detailed.map(describeModel),
            ...describeEnums(detailed).map((line) => `enum ${line}`),
        ].join('\n'),
    };
}
