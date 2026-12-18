// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
} from '@testing-library/react';
import { AddOutputDialog } from '../AddOutputDialog';
import { addProductionOutput } from '@/actions/production/production';
import { toast } from 'sonner';

vi.mock('@/actions/production/production', () => ({
    addProductionOutput: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type Props = React.ComponentProps<typeof AddOutputDialog>;
const props = {
    order: {
        id: 'wo-date-test',
        machineId: 'machine-test',
        bom: {
            productVariant: {
                primaryUnit: 'KG',
                salesUnit: 'ZAK',
                conversionFactor: 25,
            },
        },
        shifts: [
            {
                id: 'shift-test',
                shiftName: 'Malam',
                operatorId: 'operator-test',
                startTime: '2026-09-01T22:00:00+07:00',
                endTime: '2026-09-02T06:00:00+07:00',
                operator: { name: 'Operator Test' },
            },
        ],
    },
    formData: {
        operators: [{ id: 'operator-test', name: 'Operator Test' }],
        helpers: [],
        workShifts: [],
        locations: [],
        machines: [],
        rawMaterials: [],
    },
} as unknown as Props;

function dateInput() {
    return screen.getByLabelText('Tanggal Produksi (WIB)') as HTMLInputElement;
}
function form() {
    return dateInput().closest('form')!;
}
function openDialog() {
    fireEvent.click(screen.getByRole('button', { name: /Hasil Produksi/i }));
}
function addGoodOutput() {
    fireEvent.change(screen.getByLabelText('Jumlah per entri (ZAK)'), {
        target: { value: '2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tambahkan' }));
}
function addScrap() {
    fireEvent.change(screen.getAllByPlaceholderText('0.00')[0], {
        target: { value: '3' },
    });
}

describe('WO output production date', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-09-01T17:05:00Z'));
        vi.mocked(addProductionOutput).mockResolvedValue({
            success: true,
            data: null,
        });
    });
    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    it('defaults to today in WIB, with required/max and explanatory labels', () => {
        render(<AddOutputDialog {...props} />);
        openDialog();
        expect(dateInput().value).toBe('2026-09-02');
        expect(dateInput().required).toBe(true);
        expect(dateInput().max).toBe('2026-09-02');
        expect(
            screen.getByText(/stok dan jurnal dibukukan saat disimpan/),
        ).toBeTruthy();
        expect(screen.getByText('Waktu Input (WIB)')).toBeTruthy();
    });

    it('submits the selected past date without changing UOM/affal and resets after success', async () => {
        render(<AddOutputDialog {...props} />);
        openDialog();
        fireEvent.change(dateInput(), { target: { value: '2026-08-20' } });
        addGoodOutput();
        addScrap();
        fireEvent.submit(form());
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        expect(addProductionOutput).toHaveBeenCalledWith(
            expect.objectContaining({
                productionOrderId: 'wo-date-test',
                productionDate: '2026-08-20',
                shiftId: 'shift-test',
                operatorId: 'operator-test',
                quantityProduced: 50,
                enteredQuantity: 2,
                enteredUnit: 'ZAK',
                conversionFactorSnapshot: 25,
                scrapProngkolQty: 3,
            }),
        );
        openDialog();
        expect(dateInput().value).toBe('2026-09-02');
    });

    it('submits today explicitly even just after midnight with a previous-day shift', async () => {
        render(<AddOutputDialog {...props} />);
        openDialog();
        addScrap();
        fireEvent.submit(form());
        await waitFor(() => expect(addProductionOutput).toHaveBeenCalled());
        expect(addProductionOutput).toHaveBeenCalledWith(
            expect.objectContaining({
                productionDate: '2026-09-02',
                quantityProduced: 0,
                scrapProngkolQty: 3,
                enteredQuantity: undefined,
            }),
        );
    });

    it.each(['0', '0.00'])(
        'submits scrap-only output with an explicit good quantity of %s',
        async (value) => {
            render(<AddOutputDialog {...props} />);
            openDialog();
            fireEvent.change(screen.getByLabelText('Jumlah per entri (ZAK)'), {
                target: { value },
            });
            fireEvent.change(screen.getByLabelText('Prongkol (KG)'), {
                target: { value: '19.9' },
            });
            fireEvent.change(screen.getByLabelText('Daun (KG)'), {
                target: { value: '3.3' },
            });
            fireEvent.click(screen.getByRole('button', { name: 'Catat Hasil' }));
            await waitFor(() => expect(toast.success).toHaveBeenCalled());
            expect(addProductionOutput).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({
                    quantityProduced: 0,
                    scrapProngkolQty: 19.9,
                    scrapDaunQty: 3.3,
                    scrapQuantity: 0,
                    enteredQuantity: undefined,
                    enteredUnit: undefined,
                    baseQuantityProduced: undefined,
                    conversionFactorSnapshot: undefined,
                }),
            );
            expect(toast.error).not.toHaveBeenCalled();
        },
    );

    it.each(['button', 'Enter'])(
        'accepts zero via %s without adding a fictitious good-output entry',
        async (method) => {
            render(<AddOutputDialog {...props} />);
            openDialog();
            const quantity = screen.getByLabelText('Jumlah per entri (ZAK)');
            fireEvent.change(quantity, { target: { value: '0' } });
            if (method === 'button') {
                fireEvent.click(screen.getByRole('button', { name: 'Tambahkan' }));
            } else {
                fireEvent.keyDown(quantity, { key: 'Enter' });
            }
            expect(toast.error).not.toHaveBeenCalled();
            expect(screen.queryByRole('button', { name: 'Hapus entri 1' })).toBeNull();
            expect((quantity as HTMLInputElement).value).toBe('');
            addScrap();
            fireEvent.click(screen.getByRole('button', { name: 'Catat Hasil' }));
            await waitFor(() => expect(toast.success).toHaveBeenCalled());
            expect(addProductionOutput).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({ quantityProduced: 0, notes: '' }),
            );
        },
    );

    it('preserves added good output when the remaining input is zero', async () => {
        render(<AddOutputDialog {...props} />);
        openDialog();
        addGoodOutput();
        addScrap();
        fireEvent.change(screen.getByLabelText('Jumlah per entri (ZAK)'), {
            target: { value: '0' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Catat Hasil' }));
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        expect(addProductionOutput).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                quantityProduced: 50,
                enteredQuantity: 2,
                enteredUnit: 'ZAK',
                conversionFactorSnapshot: 25,
            }),
        );
    });

    it('still rejects an entirely zero output', () => {
        render(<AddOutputDialog {...props} />);
        openDialog();
        fireEvent.change(screen.getByLabelText('Jumlah per entri (ZAK)'), {
            target: { value: '0' },
        });
        fireEvent.change(screen.getByLabelText('Prongkol (KG)'), {
            target: { value: '0' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Catat Hasil' }));
        expect(addProductionOutput).not.toHaveBeenCalled();
        expect(screen.getByRole('alert').textContent).toContain(
            'Isi hasil bagus atau scrap yang dihasilkan.',
        );
    });

    it('still blocks negative good-output entries and submission', () => {
        render(<AddOutputDialog {...props} />);
        openDialog();
        addScrap();
        fireEvent.change(screen.getByLabelText('Jumlah per entri (ZAK)'), {
            target: { value: '-1' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Tambahkan' }));
        expect(screen.getByRole('alert')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Hapus entri 1' })).toBeNull();
        fireEvent.submit(form());
        expect(addProductionOutput).not.toHaveBeenCalled();
    });

    it.each(['', '2026-09-03'])(
        'rejects missing/future date %s before invoking the action',
        (value) => {
            render(<AddOutputDialog {...props} />);
            openDialog();
            addScrap();
            fireEvent.change(dateInput(), { target: { value } });
            fireEvent.submit(form());
            expect(addProductionOutput).not.toHaveBeenCalled();
            expect(toast.error).toHaveBeenCalledWith(
                expect.stringContaining('Tanggal produksi'),
            );
        },
    );

    it('retains date after a server rejection and allows retry', async () => {
        vi.mocked(addProductionOutput).mockResolvedValueOnce({
            success: false,
            error: 'Stok tidak cukup',
            code: 'BUSINESS_RULE',
        });
        render(<AddOutputDialog {...props} />);
        openDialog();
        fireEvent.change(dateInput(), { target: { value: '2026-09-01' } });
        addScrap();
        fireEvent.submit(form());
        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain('Stok tidak cukup'),
        );
        expect(dateInput().value).toBe('2026-09-01');
        expect(dateInput().disabled).toBe(false);
        fireEvent.submit(form());
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        expect(addProductionOutput).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['PRODUCTION_WIP_UNRESOLVED', 'Finance'],
        ['PRODUCTION_WIP_MATERIAL_SHORTAGE', 'Gudang → Bahan Produksi'],
    ])('shows %s without jargon and retains the request identity', async (code, guidance) => {
        vi.mocked(addProductionOutput).mockResolvedValueOnce({ success: false, code, error: 'vektor jurnal tidak valid' });
        render(<AddOutputDialog {...props} />);
        openDialog();
        await waitFor(() => expect(document.activeElement).toBe(dateInput()));
        addGoodOutput(); addScrap();
        fireEvent.submit(form());
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toContain('Hasil belum tersimpan');
        expect(alert.textContent).toContain(guidance);
        if (code === 'PRODUCTION_WIP_MATERIAL_SHORTAGE') {
            expect(alert.textContent).toContain('jangan keluarkan lagi');
            expect(alert.textContent).not.toContain('Finance');
        }
        expect(alert.textContent).not.toContain('vektor');
        // Fokus dipindah di useEffect InputFailureNotice, jadi bisa tiba setelah alert muncul di DOM.
        await waitFor(() => expect(document.activeElement).toBe(alert));
        fireEvent.submit(form());
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        expect(vi.mocked(addProductionOutput).mock.calls[0][0].clientRequestId).toBe(vi.mocked(addProductionOutput).mock.calls[1][0].clientRequestId);
    });

    it('preserves date through the zero-scrap confirmation', async () => {
        render(<AddOutputDialog {...props} />);
        openDialog();
        fireEvent.change(dateInput(), { target: { value: '2026-09-01' } });
        addGoodOutput();
        fireEvent.submit(form());
        expect(addProductionOutput).not.toHaveBeenCalled();
        expect(screen.getByText('Scrap masih 0')).toBeTruthy();
        fireEvent.submit(form());
        await waitFor(() =>
            expect(addProductionOutput).toHaveBeenCalledWith(
                expect.objectContaining({
                    productionDate: '2026-09-01',
                    scrapProngkolQty: 0,
                    scrapDaunQty: 0,
                }),
            ),
        );
    });

    it('recovers from a rejected network call without clearing input or retrying automatically', async () => {
        vi.mocked(addProductionOutput).mockRejectedValueOnce(
            new Error('Network'),
        );
        render(<AddOutputDialog {...props} />);
        openDialog();
        addScrap();
        fireEvent.submit(form());
        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain(
                'Periksa riwayat hasil',
            ),
        );
        expect(dateInput().disabled).toBe(false);
        expect(addProductionOutput).toHaveBeenCalledTimes(1);
        expect(
            (screen.getByLabelText('Prongkol (KG)') as HTMLInputElement).value,
        ).toBe('3');
    });
    it('does not silently drop an unadded result entry', () => {
        render(<AddOutputDialog {...props} />);
        openDialog();
        addScrap();
        fireEvent.change(screen.getByLabelText('Jumlah per entri (ZAK)'), {
            target: { value: '2' },
        });
        fireEvent.submit(form());
        expect(addProductionOutput).not.toHaveBeenCalled();
        expect(screen.getByRole('alert').textContent).toContain(
            'Tambahkan jumlah ke daftar hasil',
        );
    });
    it('shows removal buttons without hover and keeps the helper checkbox usable on touch', () => {
        render(
            <AddOutputDialog
                {...props}
                formData={{
                    ...props.formData,
                    helpers: [{ id: 'helper', name: 'Helper Test' }] as never,
                }}
            />,
        );
        openDialog();
        addGoodOutput();
        fireEvent.click(screen.getByLabelText('Helper Test'));
        fireEvent.click(screen.getByRole('button', { name: 'Hapus entri 1' }));
        expect(
            screen.queryByRole('button', { name: 'Hapus entri 1' }),
        ).toBeNull();
        expect(
            (screen.getByLabelText('Helper Test') as HTMLInputElement).checked,
        ).toBe(true);
    });
    it('refreshes the default when reopened on a new WIB day', () => {
        render(<AddOutputDialog {...props} />);
        openDialog();
        fireEvent.change(dateInput(), { target: { value: '2026-08-20' } });
        fireEvent.click(screen.getByRole('button', { name: 'Batal' }));
        vi.setSystemTime(new Date('2026-09-02T17:05:00Z'));
        openDialog();
        expect(dateInput().value).toBe('2026-09-03');
    });

    it('keeps one request id until the output saves, then starts a new one', async () => {
        vi.mocked(addProductionOutput).mockResolvedValueOnce({ success: false, error: 'Shift sudah ditutup' } as never);
        render(<AddOutputDialog {...props} />);
        openDialog();
        addScrap();
        fireEvent.submit(form());
        await waitFor(() => expect(addProductionOutput).toHaveBeenCalledTimes(1));
        fireEvent.submit(form());
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        openDialog();
        addScrap();
        fireEvent.submit(form());
        await waitFor(() => expect(addProductionOutput).toHaveBeenCalledTimes(3));

        const ids = vi.mocked(addProductionOutput).mock.calls.map((call) => call[0].clientRequestId);
        expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
        expect(ids[1]).toBe(ids[0]);
        expect(ids[2]).not.toBe(ids[0]);
    });

    it('reminds about the voided affal without blocking a save that omits it', async () => {
        const voided = {
            id: 'voided', status: 'VOIDED', createdAt: '2026-09-01T16:50:00Z', updatedAt: '2026-09-01T17:00:00Z',
            scrapQuantity: 9, scrapProngkolQty: 0, scrapDaunQty: 9,
        };
        const order = { ...props.order, executions: [voided] } as unknown as Props['order'];
        render(<AddOutputDialog {...props} order={order} />);
        openDialog();
        addGoodOutput();
        expect(screen.getByRole('status').textContent).toContain('mencatat affal 9 kg');

        fireEvent.change(screen.getByLabelText('Daun (KG)'), { target: { value: '9' } });
        expect(screen.queryByRole('status')).toBeNull();
        fireEvent.change(screen.getByLabelText('Daun (KG)'), { target: { value: '' } });
        expect(screen.getByRole('status')).toBeTruthy();

        fireEvent.submit(form());
        fireEvent.click(screen.getByRole('button', { name: 'Ya, Tidak Ada Scrap' }));
        await waitFor(() => expect(addProductionOutput).toHaveBeenCalledTimes(1));
        expect(addProductionOutput).toHaveBeenCalledWith(
            expect.objectContaining({ quantityProduced: 50, scrapDaunQty: 0, scrapProngkolQty: 0 }),
        );
    });
});
