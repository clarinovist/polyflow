// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminApprovalItem } from '@/lib/mobile/mobile-admin-approval-model';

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
import { FLY_OUT_MS, UNDO_WINDOW_MS } from '../approval-deck-model';

const purchase: AdminApprovalItem = {
    kind: 'PR',
    id: 'pr-1',
    title: 'PR-0001',
    subtitle: 'Kertas A4 2 KG',
    amount: null,
    urgent: false,
    createdAt: '2026-12-01T01:00:00.000Z',
};

function advance(ms: number) {
    act(() => {
        vi.advanceTimersByTime(ms);
    });
}

function stubReducedMotion(matches: boolean) {
    Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: vi.fn().mockReturnValue({ matches }),
    });
}

function getCard() {
    return screen.getByRole('article');
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    mocks.decide.mockResolvedValue({ success: true, data: null });
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    Reflect.deleteProperty(window, 'matchMedia');
});

describe('ApprovalDeck gestures', () => {
    it('approves when the card is swiped right past the threshold', () => {
        render(<ApprovalDeck items={[purchase]} />);
        const card = getCard();

        fireEvent.pointerDown(card, { clientX: 0, pointerId: 1 });
        fireEvent.pointerMove(card, { clientX: 140, pointerId: 1 });
        fireEvent.pointerUp(card, { clientX: 140, pointerId: 1 });
        advance(FLY_OUT_MS);

        expect(screen.getByText('Disetujui: PR-0001')).toBeTruthy();
    });

    it('snaps back without deciding when the swipe is shorter than the threshold', () => {
        render(<ApprovalDeck items={[purchase]} />);
        const card = getCard();

        fireEvent.pointerDown(card, { clientX: 0, pointerId: 1 });
        fireEvent.pointerMove(card, { clientX: 40, pointerId: 1 });
        fireEvent.pointerUp(card, { clientX: 40, pointerId: 1 });

        expect(card.style.transform).toContain('translateX(0px)');
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('opens the reason picker instead of rejecting when a PR is swiped left', () => {
        render(<ApprovalDeck items={[purchase]} />);
        const card = getCard();

        fireEvent.pointerDown(card, { clientX: 200, pointerId: 1 });
        fireEvent.pointerUp(card, { clientX: 20, pointerId: 1 });

        expect(screen.getByRole('button', { name: 'Kirim penolakan' })).toBeTruthy();
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('decides from the keyboard with ArrowRight on the focused card', () => {
        render(<ApprovalDeck items={[purchase]} />);

        fireEvent.keyDown(getCard(), { key: 'ArrowRight' });
        advance(FLY_OUT_MS);

        expect(screen.getByText('Disetujui: PR-0001')).toBeTruthy();
    });

    it('skips the fly-out and undo delay path when reduced motion is preferred', () => {
        stubReducedMotion(true);
        render(<ApprovalDeck items={[purchase]} />);

        fireEvent.click(screen.getByRole('button', { name: 'Setujui' }));

        expect(screen.getByText('Disetujui: PR-0001')).toBeTruthy();
        expect(mocks.decide).not.toHaveBeenCalled();
        advance(UNDO_WINDOW_MS);
        expect(mocks.decide).toHaveBeenCalledTimes(1);
    });
});
