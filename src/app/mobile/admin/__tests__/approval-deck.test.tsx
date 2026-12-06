// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminApprovalItem } from '@/lib/mobile/mobile-admin-approval-model';
import { formatRupiah } from '@/lib/utils/utils';

/** Intl memakai spasi tak putus setelah Rp; DOM text dinormalisasi. */
const RUPIAH_3001 = formatRupiah(3001).replace(/\s+/g, ' ');

const mocks = vi.hoisted(() => ({
    decide: vi.fn(),
    refresh: vi.fn(),
    toastMessage: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/actions/dashboard/mobile-admin-approvals', () => ({
    decideAdminApproval: mocks.decide,
}));
vi.mock('next/navigation', () => ({
    useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock('sonner', () => ({
    toast: { message: mocks.toastMessage, error: mocks.toastError },
}));

import { ApprovalDeck } from '../approval-deck';
import {
    FLY_OUT_MS,
    UNDO_WINDOW_MS,
} from '../approval-deck-model';

const purchase: AdminApprovalItem = {
    kind: 'PR',
    id: 'pr-1',
    title: 'PR-0001',
    subtitle: 'Kertas A4 2 KG',
    amount: 3001,
    urgent: true,
    createdAt: '2026-12-01T01:00:00.000Z',
};
const leave: AdminApprovalItem = {
    kind: 'LEAVE',
    id: 'leave-1',
    title: 'Sari',
    subtitle: 'Cuti tahunan · 10 Des – 12 Des',
    amount: null,
    urgent: false,
    createdAt: '2026-12-02T01:00:00.000Z',
};

function advance(ms: number) {
    act(() => {
        vi.advanceTimersByTime(ms);
    });
}

async function settle() {
    await act(async () => {});
}

/** Klik Setujui/Tolak lalu tunggu animasi terbang selesai. */
function tapButton(name: string) {
    fireEvent.click(screen.getByRole('button', { name }));
    advance(FLY_OUT_MS);
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    mocks.decide.mockResolvedValue({ success: true, data: null });
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('ApprovalDeck top card', () => {
    it('shows label, counter, urgent chip, amount, and both decision buttons', () => {
        render(<ApprovalDeck items={[purchase, leave]} />);

        expect(screen.getByText('Permintaan pembelian')).toBeTruthy();
        expect(screen.getByText('1 dari 2')).toBeTruthy();
        expect(screen.getByText('Mendesak')).toBeTruthy();
        expect(screen.getByText('PR-0001')).toBeTruthy();
        expect(screen.getByText(RUPIAH_3001)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Tolak' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Setujui' })).toBeTruthy();
    });

    it('shows the empty state when nothing waits for approval', () => {
        render(<ApprovalDeck items={[]} />);

        expect(screen.getByText('Tidak ada yang menunggu persetujuan')).toBeTruthy();
        expect(
            screen.getByText('Pengajuan baru dari gudang, PPIC, dan HRD muncul di sini.'),
        ).toBeTruthy();
    });
});

describe('ApprovalDeck undo window', () => {
    it('sends the approval only after the undo window closes', async () => {
        render(<ApprovalDeck items={[purchase]} />);

        tapButton('Setujui');
        expect(screen.getByText('Disetujui: PR-0001')).toBeTruthy();
        expect(mocks.decide).not.toHaveBeenCalled();

        advance(UNDO_WINDOW_MS);
        await settle();

        expect(mocks.decide).toHaveBeenCalledWith({
            kind: 'PR',
            id: 'pr-1',
            decision: 'APPROVE',
        });
    });

    it('cancels the decision and restores the card when undo is pressed', async () => {
        render(<ApprovalDeck items={[purchase]} />);

        tapButton('Setujui');
        fireEvent.click(screen.getByRole('button', { name: 'Batalkan' }));
        advance(UNDO_WINDOW_MS);
        await settle();

        expect(mocks.decide).not.toHaveBeenCalled();
        expect(screen.getByText('PR-0001')).toBeTruthy();
    });

    it('sends the pending decision at once when unmounted', () => {
        const { unmount } = render(<ApprovalDeck items={[purchase]} />);

        tapButton('Setujui');
        unmount();

        expect(mocks.decide).toHaveBeenCalledWith({
            kind: 'PR',
            id: 'pr-1',
            decision: 'APPROVE',
        });
    });

    it('sends the pending decision at once on pagehide', () => {
        render(<ApprovalDeck items={[purchase]} />);

        tapButton('Setujui');
        window.dispatchEvent(new Event('pagehide'));

        expect(mocks.decide).toHaveBeenCalledTimes(1);
    });

    it('flushes the first decision immediately when a second one is made', async () => {
        render(<ApprovalDeck items={[purchase, leave]} />);

        tapButton('Setujui');
        tapButton('Setujui');

        expect(mocks.decide).toHaveBeenCalledWith({
            kind: 'PR',
            id: 'pr-1',
            decision: 'APPROVE',
        });
        advance(UNDO_WINDOW_MS);
        await settle();
        expect(mocks.decide).toHaveBeenLastCalledWith({
            kind: 'LEAVE',
            id: 'leave-1',
            decision: 'APPROVE',
        });
    });
});

describe('ApprovalDeck rejection', () => {
    it('requires a reason before rejecting a purchase request', async () => {
        render(<ApprovalDeck items={[purchase]} />);

        fireEvent.click(screen.getByRole('button', { name: 'Tolak' }));
        const confirm = screen.getByRole('button', { name: 'Kirim penolakan' });
        expect((confirm as HTMLButtonElement).disabled).toBe(true);

        fireEvent.click(screen.getByRole('button', { name: 'Stok masih cukup' }));
        fireEvent.click(screen.getByRole('button', { name: 'Kirim penolakan' }));
        advance(FLY_OUT_MS + UNDO_WINDOW_MS);
        await settle();

        expect(mocks.decide).toHaveBeenCalledWith({
            kind: 'PR',
            id: 'pr-1',
            decision: 'REJECT',
            reason: 'Stok masih cukup',
        });
    });

    it('uses the typed text when the reason is Lainnya', async () => {
        render(<ApprovalDeck items={[purchase]} />);

        fireEvent.click(screen.getByRole('button', { name: 'Tolak' }));
        fireEvent.click(screen.getByRole('button', { name: 'Lainnya' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Alasan lainnya' }), {
            target: { value: '  Gudang sudah pesan  ' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Kirim penolakan' }));
        advance(FLY_OUT_MS + UNDO_WINDOW_MS);
        await settle();

        expect(mocks.decide).toHaveBeenCalledWith(
            expect.objectContaining({ reason: 'Gudang sudah pesan' }),
        );
    });

    it('lets leave rejection go through without a reason', async () => {
        render(<ApprovalDeck items={[leave]} />);

        fireEvent.click(screen.getByRole('button', { name: 'Tolak' }));
        const confirm = screen.getByRole('button', { name: 'Kirim penolakan' });
        expect((confirm as HTMLButtonElement).disabled).toBe(false);
        fireEvent.click(confirm);
        advance(FLY_OUT_MS + UNDO_WINDOW_MS);
        await settle();

        expect(mocks.decide).toHaveBeenCalledWith({
            kind: 'LEAVE',
            id: 'leave-1',
            decision: 'REJECT',
        });
    });
});

describe('ApprovalDeck server outcomes', () => {
    it('refreshes and tells the user when the item was already processed', async () => {
        mocks.decide.mockResolvedValue({
            success: false,
            error: 'Sudah diproses di tempat lain',
            code: 'STALE',
        });
        render(<ApprovalDeck items={[purchase]} />);

        tapButton('Setujui');
        advance(UNDO_WINDOW_MS);
        await settle();

        expect(mocks.toastMessage).toHaveBeenCalledWith('Sudah diproses di tempat lain');
        expect(mocks.refresh).toHaveBeenCalled();
        expect(screen.queryByText('PR-0001')).toBeNull();
    });

    it('restores the card and shows the server error on failure', async () => {
        mocks.decide.mockResolvedValue({
            success: false,
            error: 'Akses ditolak',
            code: 'AUTHORIZATION_ERROR',
        });
        render(<ApprovalDeck items={[purchase]} />);

        tapButton('Setujui');
        advance(UNDO_WINDOW_MS);
        await settle();

        expect(mocks.toastError).toHaveBeenCalledWith('Akses ditolak');
        expect(screen.getByText('PR-0001')).toBeTruthy();
    });

    it('restores the card when the request throws', async () => {
        mocks.decide.mockRejectedValue(new Error('network down'));
        render(<ApprovalDeck items={[purchase]} />);

        tapButton('Setujui');
        advance(UNDO_WINDOW_MS);
        await settle();

        expect(mocks.toastError).toHaveBeenCalledWith(
            'Keputusan belum tersimpan. Coba lagi.',
        );
        expect(screen.getByText('PR-0001')).toBeTruthy();
    });
});
