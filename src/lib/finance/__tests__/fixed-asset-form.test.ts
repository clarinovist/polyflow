import { describe, it, expect } from 'vitest';
import {
    suggestNextAssetCode,
    expandAssetCodes,
    filterAssetAccounts,
    filterAccumulatedDepreciationAccounts,
    filterDepreciationExpenseAccounts,
    suggestPairedAccounts,
    type AssetAccountLike,
} from '../fixed-asset-form';

function acc(
    id: string,
    name: string,
    overrides: Partial<AssetAccountLike> = {},
): AssetAccountLike {
    return {
        id,
        code: id,
        name,
        type: 'ASSET',
        category: 'FIXED_ASSET',
        isActive: true,
        parentId: null,
        ...overrides,
    };
}

const header = acc('1-2000', 'Aset Tetap');
const mesin = acc('1-211', 'Mesin Rafia', { parentId: '1-2000' });
const kendaraan = acc('1-212', 'Kendaraan', { parentId: '1-2000' });
const akumMesin = acc('1-216', 'Akum. Penyusutan Mesin Rafia', {
    parentId: '1-2000',
});
const akumKendaraan = acc('1-217', 'Akum. Penyusutan Kendaraan', {
    parentId: '1-2000',
});
const biayaMesin = acc('5-013', 'Biaya Penyusutan Mesin Rafia', {
    type: 'EXPENSE',
    category: 'COGS',
});
const biayaKendaraan = acc('6-015', 'Biaya Penyusutan Kendaraan', {
    type: 'EXPENSE',
    category: 'OPERATING_EXPENSE',
});
const biayaKirim = acc('6-002', 'Biaya Kirim', {
    type: 'EXPENSE',
    category: 'OPERATING_EXPENSE',
});
const kas = acc('1-100', 'Kas', { category: 'CURRENT_ASSET' });

const COA = [
    kas,
    header,
    mesin,
    kendaraan,
    akumMesin,
    akumKendaraan,
    biayaMesin,
    biayaKendaraan,
    biayaKirim,
];
const ids = (list: AssetAccountLike[]) => list.map((a) => a.id);

describe('suggestNextAssetCode', () => {
    it('returns the default code when there are no codes', () => {
        expect(suggestNextAssetCode([])).toBe('FA-0001');
    });

    it('increments the highest number keeping the same padding', () => {
        expect(suggestNextAssetCode(['FA-0001', 'FA-0089', 'FA-0010'])).toBe(
            'FA-0090',
        );
    });

    it('uses the dominant prefix and ignores other patterns', () => {
        expect(
            suggestNextAssetCode(['FA-0001', 'FA-0002', 'AST-9000', 'LOKER']),
        ).toBe('FA-0003');
    });

    it('falls back to the default when no code matches the pattern', () => {
        expect(suggestNextAssetCode(['LOKER', 'MESIN 1'])).toBe('FA-0001');
    });

    it('grows the width when the number overflows its padding', () => {
        expect(suggestNextAssetCode(['FA-9999'])).toBe('FA-10000');
    });
});

describe('expandAssetCodes', () => {
    it('keeps the code as is for one unit', () => {
        expect(expandAssetCodes(' FA-0090 ', 1)).toEqual(['FA-0090']);
    });

    it('increments the trailing digits with the same padding', () => {
        expect(expandAssetCodes('FA-0090', 3)).toEqual([
            'FA-0090',
            'FA-0091',
            'FA-0092',
        ]);
    });

    it('appends a numbered suffix when the code has no trailing digits', () => {
        expect(expandAssetCodes('LOKER', 2)).toEqual(['LOKER-01', 'LOKER-02']);
    });

    it('does not double the separator', () => {
        expect(expandAssetCodes('LOKER-', 2)).toEqual(['LOKER-01', 'LOKER-02']);
    });

    it('widens the number when crossing a power of ten', () => {
        expect(expandAssetCodes('FA-0099', 3)).toEqual([
            'FA-0099',
            'FA-0100',
            'FA-0101',
        ]);
    });
});

describe('account filters', () => {
    it('limits asset accounts to non-header, non-accumulated fixed assets', () => {
        expect(ids(filterAssetAccounts(COA))).toEqual(['1-211', '1-212']);
    });

    it('limits accumulated accounts to fixed-asset accounts named akumulasi', () => {
        expect(ids(filterAccumulatedDepreciationAccounts(COA))).toEqual([
            '1-216',
            '1-217',
        ]);
    });

    it('limits expense accounts to depreciation expenses', () => {
        expect(ids(filterDepreciationExpenseAccounts(COA))).toEqual([
            '5-013',
            '6-015',
        ]);
    });

    it('hides inactive accounts', () => {
        const coa = [...COA, acc('1-218', 'Akum. Lama', { isActive: false })];
        expect(ids(filterAccumulatedDepreciationAccounts(coa))).not.toContain(
            '1-218',
        );
    });

    it('falls back to all related accounts when the strict filter is empty', () => {
        const noDepreciation = [kas, biayaKirim];
        expect(
            ids(filterDepreciationExpenseAccounts(noDepreciation)),
        ).toEqual(['6-002']);
        expect(ids(filterAssetAccounts([kas, biayaKirim]))).toEqual([
            '1-100',
            '6-002',
        ]);
    });

    it('keeps the selected account visible even when filtered out', () => {
        expect(
            ids(filterDepreciationExpenseAccounts(COA, '6-002')),
        ).toEqual(['5-013', '6-015', '6-002']);
    });
});

describe('suggestPairedAccounts', () => {
    it('fills both accounts when each has a single name match', () => {
        expect(suggestPairedAccounts(mesin, COA)).toEqual({
            accumulatedDepreciationAccountId: '1-216',
            depreciationAccountId: '5-013',
        });
    });

    it('returns nothing when the match is ambiguous', () => {
        const ambiguous = [
            ...COA,
            acc('1-219', 'Akum. Penyusutan Mesin Rafia Lama', {
                parentId: '1-2000',
            }),
        ];
        expect(suggestPairedAccounts(mesin, ambiguous)).toEqual({
            depreciationAccountId: '5-013',
        });
    });

    it('returns nothing when no account carries the asset name', () => {
        expect(suggestPairedAccounts(acc('1-300', 'Tanah'), COA)).toEqual({});
    });
});

describe('real COA: Indonesian chart with a shared suffix', () => {
    const parent = acc('1-2000', 'ASET TETAP');
    const child = (id: string, name: string) =>
        acc(id, name, { parentId: '1-2000' });
    const tanah = child('1-211', 'Tanah');
    const bangunan = child('1-212b', 'Bangunan Rafia');
    const mesinR = child('1-213b', 'Mesin Rafia');
    const kendaraanR = child('1-214', 'Kendaraan');
    const kantor = child('1-215b', 'Peralatan Kantor Rafia');
    const exp = (id: string, name: string, category = 'OPERATING_EXPENSE') =>
        acc(id, name, { type: 'EXPENSE', category });
    const COA_ID = [
        parent,
        tanah,
        bangunan,
        mesinR,
        kendaraanR,
        kantor,
        child('1-216b', 'Akum. Penyusutan Bangunan Rafia'),
        child('1-217b', 'Akum. Penyusutan Mesin Rafia'),
        child('1-218', 'Akum. Penyusutan Kendaraan'),
        child('1-219b', 'Akum. Penyusutan Peralatan Kantor Rafia'),
        exp('5-013b', 'Biaya Penyusutan Mesin Rafia', 'COGS'),
        exp('6-007', 'Biaya Penyusutan Asuransi Manufaktur Plastik'),
        exp('6-015b', 'Biaya Penyusutan Kantor Rafia'),
        exp('6-016', 'Biaya Penyusutan Sewa Gudang'),
        exp('6-040', 'Biaya Penyusutan Platform Aplikasi'),
        exp('6-041', 'Biaya Penyusutan Bangunan Rafia'),
    ];

    it('pairs Peralatan Kantor Rafia by its distinctive words', () => {
        expect(suggestPairedAccounts(kantor, COA_ID)).toEqual({
            accumulatedDepreciationAccountId: '1-219b',
            depreciationAccountId: '6-015b',
        });
    });

    it('pairs Mesin Rafia with the COGS depreciation expense', () => {
        expect(suggestPairedAccounts(mesinR, COA_ID)).toEqual({
            accumulatedDepreciationAccountId: '1-217b',
            depreciationAccountId: '5-013b',
        });
    });

    it('pairs Bangunan Rafia', () => {
        expect(suggestPairedAccounts(bangunan, COA_ID)).toEqual({
            accumulatedDepreciationAccountId: '1-216b',
            depreciationAccountId: '6-041',
        });
    });

    it('fills only the accumulated side when no expense account matches', () => {
        expect(suggestPairedAccounts(kendaraanR, COA_ID)).toEqual({
            accumulatedDepreciationAccountId: '1-218',
        });
    });

    it('pairs nothing for Tanah', () => {
        expect(suggestPairedAccounts(tanah, COA_ID)).toEqual({});
    });
});

describe('real COA: English chart', () => {
    const acct = (id: string, name: string, parentId: string | null) =>
        acc(id, name, { parentId });
    const COA_EN = [
        acct('12000', 'Fixed Assets', null),
        acct('12001', 'Machinery & Equipment', '12000'),
        acct('12002', 'Accumulated Depreciation - Machinery', '12000'),
        acct('12100', 'Machinery & Equipment', '12000'),
        acct('12110', 'Extrusion Machines', '12100'),
        acct('12120', 'Mixing Equipment', '12100'),
        acct('12190', 'Accumulated Depreciation - Machinery', '12100'),
        acct('12200', 'Buildings', '12000'),
        acct('12290', 'Accumulated Depreciation - Buildings', '12200'),
        acct('12300', 'Vehicles', '12000'),
        acct('12390', 'Accumulated Depreciation - Vehicles', '12300'),
        acc('53100', 'Machine Depreciation', {
            type: 'EXPENSE',
            category: 'COGS',
        }),
    ];
    const byId = (id: string) => COA_EN.find((a) => a.id === id)!;

    it('keeps parents whose only child is their accumulated account selectable', () => {
        const listed = ids(filterAssetAccounts(COA_EN));
        expect(listed).toEqual(
            expect.arrayContaining(['12001', '12110', '12120', '12200', '12300']),
        );
        expect(listed).not.toContain('12000');
        expect(listed).not.toContain('12100');
    });

    it('pairs Buildings with its accumulated account and no expense', () => {
        expect(suggestPairedAccounts(byId('12200'), COA_EN)).toEqual({
            accumulatedDepreciationAccountId: '12290',
        });
    });

    it('pairs Vehicles with its accumulated account', () => {
        expect(suggestPairedAccounts(byId('12300'), COA_EN)).toEqual({
            accumulatedDepreciationAccountId: '12390',
        });
    });

    it('pairs nothing when two accumulated accounts tie', () => {
        expect(suggestPairedAccounts(byId('12001'), COA_EN)).toEqual({});
    });
});
