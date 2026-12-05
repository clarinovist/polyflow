import { describe, expect, it } from 'vitest';
import { deriveRecipeAccess } from '../recipe-access';

describe('deriveRecipeAccess', () => {
    it('maps a sales-order query to /sales/orders as financial', () => {
        // Arrange
        const sql = 'SELECT count(*) FROM "SalesOrder" WHERE "orderDate" >= :dari';

        // Act
        const access = deriveRecipeAccess(sql);

        // Assert
        expect(access).toEqual({ ok: true, resources: ['/sales/orders'], sensitivity: 'financial' });
    });

    it('maps delivery and warehouse tables to normal sensitivity', () => {
        expect(deriveRecipeAccess('SELECT * FROM "DeliveryOrder"')).toEqual({
            ok: true,
            resources: ['/sales/deliveries'],
            sensitivity: 'normal',
        });
        expect(deriveRecipeAccess('SELECT * FROM "StockMovement"')).toEqual({
            ok: true,
            resources: ['/warehouse/inventory'],
            sensitivity: 'normal',
        });
    });

    it('maps production tables to /production/orders as normal', () => {
        expect(deriveRecipeAccess('SELECT * FROM "ProductionOrder"')).toEqual({
            ok: true,
            resources: ['/production/orders'],
            sensitivity: 'normal',
        });
    });

    it('maps journal and account tables to /finance', () => {
        const sql = 'SELECT * FROM "JournalLine" jl JOIN "Account" a ON a."id" = jl."accountId"';
        expect(deriveRecipeAccess(sql)).toEqual({
            ok: true,
            resources: ['/finance'],
            sensitivity: 'financial',
        });
    });

    it('reads purchase invoices as /finance/invoices/purchase, whatever menu the model named', () => {
        // Regression: access comes from the SQL alone; the proposer's label is never an input.
        const sql = 'SELECT sum("grandTotal") FROM "PurchaseInvoice" WHERE "invoiceDate" >= :dari';
        expect(deriveRecipeAccess(sql)).toEqual({
            ok: true,
            resources: ['/finance/invoices/purchase'],
            sensitivity: 'financial',
        });
    });

    it('unions the menus of a multi-table query and takes the strictest sensitivity', () => {
        const sql = 'SELECT 1 FROM "SalesOrder" so JOIN "Inventory" i ON true';
        expect(deriveRecipeAccess(sql)).toEqual({
            ok: true,
            resources: ['/sales/orders', '/warehouse/inventory'],
            sensitivity: 'financial',
        });
    });

    it('ignores quoted column names that are not models', () => {
        const sql = 'SELECT so."orderNumber", so."notes" FROM "SalesOrder" so';
        expect(deriveRecipeAccess(sql)).toEqual({
            ok: true,
            resources: ['/sales/orders'],
            sensitivity: 'financial',
        });
    });

    it('rejects personal HRD tables', () => {
        expect(deriveRecipeAccess('SELECT count(*) FROM "Employee"')).toMatchObject({ ok: false });
        expect(deriveRecipeAccess('SELECT * FROM "Payslip"')).toMatchObject({ ok: false });
    });

    it('rejects denied platform tables', () => {
        expect(deriveRecipeAccess('SELECT * FROM "User"')).toMatchObject({ ok: false });
    });

    it('rejects a table that no rule maps', () => {
        expect(deriveRecipeAccess('SELECT * FROM "Budget"')).toMatchObject({
            ok: false,
            reason: expect.stringContaining('belum dipetakan'),
        });
    });

    it('rejects a query that reads only master-data tables', () => {
        expect(deriveRecipeAccess('SELECT name FROM "Customer"')).toMatchObject({ ok: false });
    });

    it('rejects an unquoted relation that the quoted-identifier scan cannot see', () => {
        expect(deriveRecipeAccess('SELECT * FROM salesorder')).toMatchObject({ ok: false });
    });

    it('rejects an unquoted snake_case table used in a comma join', () => {
        expect(deriveRecipeAccess('SELECT * FROM "SalesOrder" so, period_locks pl')).toMatchObject({ ok: false });
    });

    it('maps a quoted snake_case DB name back to its model and rejects it when unmapped', () => {
        expect(deriveRecipeAccess('SELECT * FROM "period_locks"')).toMatchObject({ ok: false });
        expect(deriveRecipeAccess('SELECT * FROM "owner_hpp_workspaces"')).toMatchObject({ ok: false });
    });

    it('treats the machine table as financial because it stores cost per hour', () => {
        expect(deriveRecipeAccess('SELECT "costPerHour" FROM "Machine"')).toEqual({
            ok: true,
            resources: ['/production/orders'],
            sensitivity: 'financial',
        });
    });

    it('fails closed on SQL the scanner cannot read cleanly', () => {
        expect(deriveRecipeAccess('SELECT * FROM "SalesOrder" -- note')).toMatchObject({ ok: false });
    });

    it('rejects SQL that reads no table', () => {
        expect(deriveRecipeAccess('SELECT 1')).toMatchObject({ ok: false });
    });
});
