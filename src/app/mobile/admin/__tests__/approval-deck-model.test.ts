import { describe, expect, it } from 'vitest';
import {
    SWIPE_THRESHOLD_PX,
    canConfirmReject,
    cardTransform,
    flyOutOffset,
    resolveRejectReason,
    resolveSwipeIntent,
    swipeHintStrength,
} from '../approval-deck-model';

describe('approval deck model', () => {
    it('returns no reason until a preset or non-empty custom text is chosen', () => {
        expect(resolveRejectReason(null, '')).toBeUndefined();
        expect(resolveRejectReason('Harga perlu dicek', '')).toBe('Harga perlu dicek');
        expect(resolveRejectReason('Lainnya', '   ')).toBeUndefined();
        expect(resolveRejectReason('Lainnya', '  Catatan  ')).toBe('Catatan');
    });

    it('requires a reason for PR rejection but not for leave rejection', () => {
        expect(canConfirmReject('PR', undefined)).toBe(false);
        expect(canConfirmReject('PR', 'Stok masih cukup')).toBe(true);
        expect(canConfirmReject('LEAVE', undefined)).toBe(true);
    });

    it('maps swipe distance to approve, reject, or snap back', () => {
        expect(resolveSwipeIntent(SWIPE_THRESHOLD_PX + 1)).toBe('APPROVE');
        expect(resolveSwipeIntent(-(SWIPE_THRESHOLD_PX + 1))).toBe('REJECT');
        expect(resolveSwipeIntent(SWIPE_THRESHOLD_PX)).toBeNull();
        expect(resolveSwipeIntent(0)).toBeNull();
    });

    it('caps the hint strength at one and rotates the card by distance', () => {
        expect(swipeHintStrength(45)).toBe(0.5);
        expect(swipeHintStrength(500)).toBe(1);
        expect(cardTransform(22)).toBe('translateX(22px) rotate(1deg)');
        expect(flyOutOffset('APPROVE')).toBeGreaterThan(0);
        expect(flyOutOffset('REJECT')).toBeLessThan(0);
    });
});
