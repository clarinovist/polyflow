// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    clearAnalyticsSessionId,
    getOrCreateAnalyticsSessionId,
    sendUsageBeacon,
} from '../usage-beacon';

describe('usage-beacon', () => {
    beforeEach(() => {
        sessionStorage.clear();
        Object.defineProperty(navigator, 'sendBeacon', { value: undefined, configurable: true });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('creates, reuses, and clears a session id per storage key', () => {
        const a = getOrCreateAnalyticsSessionId('key-a');
        expect(getOrCreateAnalyticsSessionId('key-a')).toBe(a);
        expect(getOrCreateAnalyticsSessionId('key-b')).not.toBe(a);
        clearAnalyticsSessionId('key-a');
        expect(sessionStorage.getItem('key-a')).toBeNull();
    });

    it('returns a fallback id when storage is unavailable', () => {
        vi.stubGlobal('sessionStorage', {
            getItem: () => {
                throw new Error('blocked');
            },
        });
        expect(getOrCreateAnalyticsSessionId('key-x')).toBe('fallback-session');
    });

    it('reports fetch failures as not sent', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
        expect(await sendUsageBeacon('/x', { a: 1 })).toBe(false);
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
        expect(await sendUsageBeacon('/x', { a: 1 })).toBe(false);
    });

    it('falls back to fetch when sendBeacon throws', async () => {
        Object.defineProperty(navigator, 'sendBeacon', {
            value: () => {
                throw new Error('boom');
            },
            configurable: true,
        });
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
        expect(await sendUsageBeacon('/x', { a: 1 })).toBe(true);
    });
});
