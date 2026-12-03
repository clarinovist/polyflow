import { describe, expect, it } from 'vitest';
import {
    getRedirectUrl,
    unstable_getResponseFromNextConfig,
} from 'next/experimental/testing/server';
import nextConfig from '../../../next.config';

// Halaman redirect legacy dipindah dari page.tsx ke next.config redirects().
// Config-only: proxy/auth dan routing filesystem di luar cakupan test ini.
async function redirectOf(pathname: string) {
    const response = await unstable_getResponseFromNextConfig({
        url: `https://example.test${pathname}`,
        nextConfig,
    });
    return { status: response.status, location: getRedirectUrl(response) };
}

describe('legacy page redirects', () => {
    it.each([
        ['/dashboard/maklon/receipts', '/maklon/receipts'],
        ['/dashboard/maklon/receipts?startDate=2026-11-01', '/maklon/receipts?startDate=2026-11-01'],
        ['/dashboard/maklon/receipts/rc-1', '/maklon/receipts/rc-1'],
        ['/dashboard/maklon/returns', '/maklon/returns'],
        ['/dashboard/maklon/returns?search=abc', '/maklon/returns?search=abc'],
        ['/dashboard/maklon/returns/rt-1', '/maklon/returns/rt-1'],
        ['/dashboard/maklon/returns/create', '/maklon/returns/create'],
        ['/sales/quotations/create', '/sales/orders/create?intent=quotation'],
        ['/sales/quotations/so-1', '/sales/orders/so-1'],
        ['/sales/quotations/so-1/edit', '/sales/orders/so-1/edit'],
    ])('redirects %s to %s', async (source, destination) => {
        const { status, location } = await redirectOf(source);
        expect(status).toBe(308);
        expect(location).toBe(`https://example.test${destination}`);
    });

    it.each(['/sales/quotations', '/maklon/returns', '/sales/orders/so-1', '/dashboard/maklon-other'])(
        'does not redirect %s',
        async (pathname) => {
            expect((await redirectOf(pathname)).location).toBeNull();
        },
    );
});
