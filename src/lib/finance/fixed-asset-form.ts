/**
 * Fungsi murni untuk form aset tetap: saran kode, ekspansi kode per unit, dan
 * saringan akun GL. Dipakai bersama oleh form (klien) dan server action.
 */

export const MAX_ASSET_QUANTITY = 50;
export const DEFAULT_ASSET_CODE = 'FA-0001';

const CODE_PATTERN = /^([A-Za-z]+)-(\d+)$/;
const TRAILING_DIGITS = /^(.*?)(\d+)$/;
const MAX_SAFE_DIGITS = 15;
const SEQUENCE_SEPARATOR = '-';
const SEPARATOR_ENDING = /[-_.\s]$/;
const FALLBACK_SEQUENCE_WIDTH = 2;

const ACCUMULATED_NAME = /akum|accum/i;
const DEPRECIATION_NAME = /penyusutan|depresiasi|depreciation|amortisasi/i;

// --- Kode aset ---------------------------------------------------------

interface CodeParts {
    prefix: string;
    digits: string;
}

function parseCode(code: string): CodeParts | null {
    const match = CODE_PATTERN.exec(code.trim());
    if (!match) return null;
    return { prefix: match[1], digits: match[2] };
}

function pickDominantPrefix(parts: readonly CodeParts[]): string {
    const counts = new Map<string, number>();
    for (const { prefix } of parts) {
        counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
    let best = '';
    let bestCount = 0;
    for (const [prefix, count] of counts) {
        if (count > bestCount) {
            best = prefix;
            bestCount = count;
        }
    }
    return best;
}

/**
 * Kode berikutnya dari kode yang sudah ada: prefix dominan berpola
 * <huruf>-<angka>, angka terbesar + 1 dengan lebar digit yang sama.
 */
export function suggestNextAssetCode(existingCodes: readonly string[]): string {
    const parts = existingCodes
        .map(parseCode)
        .filter((p): p is CodeParts => p !== null)
        .filter((p) => p.digits.length <= MAX_SAFE_DIGITS);
    if (parts.length === 0) return DEFAULT_ASSET_CODE;

    const prefix = pickDominantPrefix(parts);
    const sameFamily = parts.filter((p) => p.prefix === prefix);
    const max = Math.max(...sameFamily.map((p) => Number(p.digits)));
    const width = Math.max(...sameFamily.map((p) => p.digits.length));
    return `${prefix}-${String(max + 1).padStart(width, '0')}`;
}

function sequentialFromNumber(
    head: string,
    digits: string,
    quantity: number,
): string[] {
    const start = Number(digits);
    return Array.from(
        { length: quantity },
        (_, i) => `${head}${String(start + i).padStart(digits.length, '0')}`,
    );
}

function sequentialWithSuffix(base: string, quantity: number): string[] {
    const separator = SEPARATOR_ENDING.test(base) ? '' : SEQUENCE_SEPARATOR;
    return Array.from(
        { length: quantity },
        (_, i) =>
            `${base}${separator}${String(i + 1).padStart(FALLBACK_SEQUENCE_WIDTH, '0')}`,
    );
}

/**
 * Daftar kode untuk N unit. Satu unit memakai kode apa adanya; lebih dari
 * satu menaikkan angka di ujung kode (FA-0090 x3 -> FA-0090..FA-0092) atau
 * menambah akhiran -01, -02 bila kode tidak berakhiran angka.
 */
export function expandAssetCodes(baseCode: string, quantity: number): string[] {
    const base = baseCode.trim();
    if (quantity <= 1) return [base];

    const match = TRAILING_DIGITS.exec(base);
    if (match && match[2].length <= MAX_SAFE_DIGITS) {
        return sequentialFromNumber(match[1], match[2], quantity);
    }
    return sequentialWithSuffix(base, quantity);
}

// --- Saringan akun GL --------------------------------------------------

export interface AssetAccountLike {
    id: string;
    code: string;
    name: string;
    type: string;
    category: string;
    isActive: boolean;
    parentId?: string | null;
}

function activeAccounts<T extends AssetAccountLike>(
    accounts: readonly T[],
): T[] {
    return accounts.filter((a) => a.isActive);
}

function headerIds(accounts: readonly AssetAccountLike[]): Set<string> {
    const ids = new Set<string>();
    for (const a of accounts) {
        if (a.parentId) ids.add(a.parentId);
    }
    return ids;
}

function strictAssetAccounts<T extends AssetAccountLike>(
    accounts: readonly T[],
): T[] {
    const headers = headerIds(accounts);
    return activeAccounts(accounts).filter(
        (a) =>
            a.category === 'FIXED_ASSET' &&
            !headers.has(a.id) &&
            !ACCUMULATED_NAME.test(a.name),
    );
}

function strictAccumulatedAccounts<T extends AssetAccountLike>(
    accounts: readonly T[],
): T[] {
    const headers = headerIds(accounts);
    return activeAccounts(accounts).filter(
        (a) =>
            a.category === 'FIXED_ASSET' &&
            !headers.has(a.id) &&
            ACCUMULATED_NAME.test(a.name),
    );
}

function strictExpenseAccounts<T extends AssetAccountLike>(
    accounts: readonly T[],
): T[] {
    const headers = headerIds(accounts);
    return activeAccounts(accounts).filter(
        (a) =>
            a.type === 'EXPENSE' &&
            !headers.has(a.id) &&
            DEPRECIATION_NAME.test(a.name),
    );
}

/** Saringan ketat kosong -> semua akun aktif tipe terkait -> semua akun aktif. */
function withFallback<T extends AssetAccountLike>(
    accounts: readonly T[],
    strict: readonly T[],
    related: (a: T) => boolean,
): T[] {
    if (strict.length > 0) return [...strict];
    const relatedAccounts = activeAccounts(accounts).filter(related);
    if (relatedAccounts.length > 0) return relatedAccounts;
    return activeAccounts(accounts);
}

/** Pertahankan akun terpilih (mis. aset lama) walau di luar saringan. */
function keepSelected<T extends AssetAccountLike>(
    accounts: readonly T[],
    filtered: readonly T[],
    selectedId: string | undefined,
): T[] {
    if (!selectedId || filtered.some((a) => a.id === selectedId)) {
        return [...filtered];
    }
    const selected = accounts.find((a) => a.id === selectedId);
    if (!selected) return [...filtered];
    return accounts.filter(
        (a) => a.id === selectedId || filtered.some((f) => f.id === a.id),
    );
}

export function filterAssetAccounts<T extends AssetAccountLike>(
    accounts: readonly T[],
    selectedId?: string,
): T[] {
    const filtered = withFallback(
        accounts,
        strictAssetAccounts(accounts),
        (a) => a.category === 'FIXED_ASSET',
    );
    return keepSelected(accounts, filtered, selectedId);
}

export function filterAccumulatedDepreciationAccounts<
    T extends AssetAccountLike,
>(accounts: readonly T[], selectedId?: string): T[] {
    const filtered = withFallback(
        accounts,
        strictAccumulatedAccounts(accounts),
        (a) => a.category === 'FIXED_ASSET',
    );
    return keepSelected(accounts, filtered, selectedId);
}

export function filterDepreciationExpenseAccounts<T extends AssetAccountLike>(
    accounts: readonly T[],
    selectedId?: string,
): T[] {
    const filtered = withFallback(
        accounts,
        strictExpenseAccounts(accounts),
        (a) => a.type === 'EXPENSE',
    );
    return keepSelected(accounts, filtered, selectedId);
}

// --- Pasangan akun otomatis -------------------------------------------

export interface PairedAccountIds {
    accumulatedDepreciationAccountId?: string;
    depreciationAccountId?: string;
}

function normalizeName(name: string): string {
    return name.toLowerCase().replace(/\s+/g, ' ').trim();
}

function singleMatch<T extends AssetAccountLike>(
    candidates: readonly T[],
    assetName: string,
): T | undefined {
    if (!assetName) return undefined;
    const matches = candidates.filter((c) =>
        normalizeName(c.name).includes(assetName),
    );
    return matches.length === 1 ? matches[0] : undefined;
}

/**
 * Akun akumulasi & biaya penyusutan yang namanya memuat nama Akun Aset.
 * Hanya diisi bila kandidatnya tunggal; ambigu atau tidak ada -> kosong.
 */
export function suggestPairedAccounts(
    assetAccount: AssetAccountLike,
    accounts: readonly AssetAccountLike[],
): PairedAccountIds {
    const assetName = normalizeName(assetAccount.name);
    const accumulated = singleMatch(
        strictAccumulatedAccounts(accounts),
        assetName,
    );
    const expense = singleMatch(strictExpenseAccounts(accounts), assetName);
    return {
        ...(accumulated
            ? { accumulatedDepreciationAccountId: accumulated.id }
            : {}),
        ...(expense ? { depreciationAccountId: expense.id } : {}),
    };
}
