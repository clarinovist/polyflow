import { describe, it, expect } from 'vitest';
import { clientIpFromHeaders } from '../client-ip-from-headers';

const read = (values: Record<string, string>) => new Headers(values);

describe('clientIpFromHeaders', () => {
    it('mendahulukan x-real-ip yang ditimpa nginx', () => {
        const headers = read({
            'x-real-ip': '10.9.9.9',
            'x-forwarded-for': '1.1.1.1, 10.2.2.2',
        });
        expect(clientIpFromHeaders(headers, 'unknown')).toBe('10.9.9.9');
    });

    it('memakai elemen terakhir x-forwarded-for, bukan yang bisa dipalsukan', () => {
        const headers = read({ 'x-forwarded-for': '1.1.1.1, 10.2.2.2 ' });
        expect(clientIpFromHeaders(headers, 'unknown')).toBe('10.2.2.2');
    });

    it('memakai x-forwarded-for tunggal apa adanya', () => {
        const headers = read({ 'x-forwarded-for': '10.3.3.3' });
        expect(clientIpFromHeaders(headers, 'unknown')).toBe('10.3.3.3');
    });

    it.each([{}, { 'x-real-ip': '  ' }, { 'x-forwarded-for': '1.1.1.1, ' }])(
        'memakai fallback untuk %j',
        (values) => {
            const headers = read(values as Record<string, string>);
            expect(clientIpFromHeaders(headers, 'unknown')).toBe('unknown');
        },
    );

    it('memakai fallback bila tidak ada header sama sekali', () => {
        expect(clientIpFromHeaders(undefined, '127.0.0.1')).toBe('127.0.0.1');
    });
});
