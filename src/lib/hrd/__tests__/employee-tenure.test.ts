import { describe, expect, it } from 'vitest';
import { describeTenure, type TenureSource } from '../employee-tenure';

/** 15 Des 2026, 10:00 WIB. */
const TODAY = new Date('2026-12-15T03:00:00Z');

function emp(overrides: Partial<TenureSource> = {}): TenureSource {
    return {
        status: 'ACTIVE',
        employmentStatus: 'PERMANENT',
        joinDate: new Date('2024-01-12T00:00:00Z'),
        ...overrides,
    };
}

function durationOf(joinDate: string, asOf: string | Date = TODAY) {
    return describeTenure(
        emp({ joinDate: new Date(joinDate) }),
        typeof asOf === 'string' ? new Date(asOf) : asOf,
    ).duration;
}

describe('describeTenure', () => {
    it('menyebut tahun dan bulan sejak tanggal masuk', () => {
        expect(describeTenure(emp(), TODAY)).toEqual({
            joinedOn: '12 Jan 2024',
            duration: '2 tahun 11 bulan',
        });
    });

    it.each([
        ['tepat di hari ulang tahun kerja', '2024-12-15T00:00:00Z', '2 tahun'],
        ['sehari sebelumnya', '2024-12-16T00:00:00Z', '1 tahun 11 bulan'],
        ['belum genap setahun', '2026-09-10T00:00:00Z', '3 bulan'],
        ['belum genap sebulan', '2026-12-01T00:00:00Z', 'Kurang dari 1 bulan'],
        ['hari pertama kerja', '2026-12-15T00:00:00Z', 'Kurang dari 1 bulan'],
    ])('%s', (_label, joinDate, expected) => {
        expect(durationOf(joinDate)).toBe(expected);
    });

    it('memakai hari terakhir bulan bila tanggal masuknya tidak ada di bulan itu', () => {
        const joined31st = '2026-01-31T00:00:00Z';
        expect(durationOf(joined31st, '2026-02-27T03:00:00Z')).toBe(
            'Kurang dari 1 bulan',
        );
        expect(durationOf(joined31st, '2026-02-28T03:00:00Z')).toBe('1 bulan');
        expect(
            durationOf('2024-02-29T00:00:00Z', '2025-02-28T03:00:00Z'),
        ).toBe('1 tahun');
    });

    it('menghitung per tanggal WIB, bukan jam server', () => {
        const joined = '2026-11-15T00:00:00Z';
        // 14 Des 23:00 WIB, lalu 15 Des 01:00 WIB.
        expect(durationOf(joined, '2026-12-14T16:00:00Z')).toBe(
            'Kurang dari 1 bulan',
        );
        expect(durationOf(joined, '2026-12-14T18:00:00Z')).toBe('1 bulan');
    });

    it('membaca tanggal masuk yang tersimpan sebagai tengah malam WIB', () => {
        expect(
            describeTenure(
                emp({ joinDate: new Date('2024-12-14T17:00:00Z') }),
                TODAY,
            ),
        ).toEqual({ joinedOn: '15 Des 2024', duration: '2 tahun' });
    });

    it('tanggal masuk di masa depan berarti belum mulai', () => {
        expect(durationOf('2027-01-02T00:00:00Z')).toBe('Belum mulai');
    });

    it.each([
        ['nonaktif', { status: 'INACTIVE' }],
        ['resign', { employmentStatus: 'RESIGNED' }],
        ['PHK', { employmentStatus: 'TERMINATED' }],
    ])(
        'karyawan %s hanya punya tanggal masuk karena tanggal keluarnya tidak dicatat',
        (_label, overrides) => {
            expect(describeTenure(emp(overrides), TODAY)).toEqual({
                joinedOn: '12 Jan 2024',
                duration: null,
            });
        },
    );

    it.each([
        ['kosong', null],
        ['tidak ada', undefined],
        ['rusak', 'bukan tanggal'],
    ])('tanggal masuk %s tidak dihitung sebagai 0', (_label, joinDate) => {
        expect(describeTenure(emp({ joinDate }), TODAY)).toEqual({
            joinedOn: null,
            duration: null,
        });
    });

    it('menerima tanggal yang sudah diserialisasi menjadi teks', () => {
        expect(
            describeTenure(
                emp({ joinDate: '2024-01-12T00:00:00.000Z' }),
                TODAY,
            ).duration,
        ).toBe('2 tahun 11 bulan');
    });
});
