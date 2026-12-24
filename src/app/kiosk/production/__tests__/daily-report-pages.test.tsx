// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HdKioskPage from '../hd/page';
import PotongPlongKioskPage from '../potongplong/page';

const mocks = vi.hoisted(() => ({ session: vi.fn(), enabled: vi.fn(), orders: vi.fn(), machines: vi.fn(), employees: vi.fn(), form: vi.fn() }));
vi.mock('@/lib/auth/kiosk-operator-session', () => ({ getKioskOperatorSession: mocks.session }));
vi.mock('@/lib/core/tenant', () => ({ withTenantPage: (fn: unknown) => fn }));
vi.mock('@/services/settings/kiosk-feature-service', () => ({ readKioskFeatureSettings: mocks.enabled }));
vi.mock('@/actions/production/production-orders', () => ({ getProductionOrders: mocks.orders }));
vi.mock('@/actions/production/machines', () => ({ getMachines: mocks.machines }));
vi.mock('@/lib/core/prisma', () => ({ prisma: { employee: { findMany: mocks.employees } } }));
vi.mock('@/lib/config/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../hd/HdProductionForm', () => ({ default: (props: unknown) => { mocks.form(props); return null; } }));
vi.mock('next/navigation', () => ({ redirect: () => { throw new Error('redirect'); } }));

beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabled.mockResolvedValue(true);
    mocks.session.mockResolvedValue({ employeeId: 'operator-1', name: 'Operator Uji', code: 'OP-TEST', tenantId: 'tenant-test' });
    const order = { id: 'order-1', orderNumber: 'SPK-TEST', notes: 'private-order-note', bom: { productVariant: {
        name: 'Produk Uji', primaryUnit: 'KG', salesUnit: 'BAL', conversionFactor: 10, costPrice: 123, sellingPrice: 456,
    } } };
    mocks.orders.mockResolvedValue([{ ...order, status: 'RELEASED' }, { ...order, id: 'closed', status: 'COMPLETED' }]);
    mocks.machines.mockResolvedValue({ success: true, data: [{ id: 'machine-1', name: 'Mesin Uji', costPerHour: 123 }] });
    mocks.employees.mockResolvedValue([
        { id: 'operator-1', name: 'Operator Uji', status: 'ACTIVE', pinHash: 'fake-secret', salary: 123, nik: 'fake-id', bankAccount: 'fake-account' },
    ]);
});
afterEach(cleanup);

describe('legacy Potong/Plong page', () => {
    it('sends stale tablets back to the hub without reading the flag, session or form data', () => {
        expect(() => PotongPlongKioskPage()).toThrow('redirect');
        expect(mocks.enabled).not.toHaveBeenCalled();
        expect(mocks.session).not.toHaveBeenCalled();
        expect(mocks.orders).not.toHaveBeenCalled();
    });
});

describe('HD public page DTO', () => {
    it('passes only display identifiers/names/unit metadata to the client', async () => {
        render(await HdKioskPage());
        expect(mocks.form.mock.calls[0][0]).toEqual({
            operator: { id: 'operator-1', name: 'Operator Uji' },
            orders: [{ id: 'order-1', orderNumber: 'SPK-TEST', bom: { productVariant: {
                name: 'Produk Uji', primaryUnit: 'KG', salesUnit: 'BAL', conversionFactor: 10,
            } } }],
            machines: [{ id: 'machine-1', name: 'Mesin Uji' }], employees: [{ id: 'operator-1', name: 'Operator Uji' }],
        });
        // Karyawan nonaktif dan data sensitif disaring di query, bukan di klien.
        expect(mocks.employees).toHaveBeenCalledWith({
            where: { status: 'ACTIVE' },
            select: { id: true, name: true },
            orderBy: { createdAt: 'desc' },
        });
        const back = screen.getByRole('link', { name: /Kembali ke hub/ });
        expect(back.getAttribute('href')).toBe('/kiosk');
        expect(back.className).toContain('min-h-12');
    });
    it('requires a PIN session before reading any form data', async () => {
        mocks.session.mockResolvedValue(null);
        await expect(HdKioskPage()).rejects.toThrow('redirect');
        expect(mocks.orders).not.toHaveBeenCalled();
        expect(mocks.employees).not.toHaveBeenCalled();
    });
    it('keeps the feature gate before data reads', async () => {
        mocks.enabled.mockResolvedValue(false);
        await expect(HdKioskPage()).rejects.toThrow('redirect');
        expect(mocks.orders).not.toHaveBeenCalled();
    });
    it('keeps empty fallback lists when the existing read actions fail', async () => {
        mocks.machines.mockResolvedValue({ success: false });
        mocks.employees.mockRejectedValue(new Error('DB unavailable'));
        render(await HdKioskPage());
        expect(mocks.form.mock.calls[0][0]).toMatchObject({ machines: [], employees: [] });
    });
});
