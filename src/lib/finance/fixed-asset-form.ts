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

/**
 * Akun induk = punya anak selain akun akumulasi penyusutan. Akun yang satu-
 * satunya anaknya adalah akumulasi miliknya sendiri (mis. "Buildings" ->
 * "Accumulated Depreciation - Buildings") tetap akun daftar yang boleh dipilih.
 */
function headerIds(accounts: readonly AssetAccountLike[]): Set<string> {
    const ids = new Set<string>();
    for (const a of accounts) {
        if (a.parentId && !ACCUMULATED_NAME.test(a.name)) ids.add(a.parentId);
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

const NOISE_TOKENS: ReadonlySet<string> = new Set([
    'akum',
    'akumulasi',
    'penyusutan',
    'biaya',
    'beban',
    'accumulated',
    'accum',
    'depreciation',
    'depresiasi',
    'amortisasi',
    'expense',
    'dan',
    'and',
    'of',
]);

const NON_WORD_PATTERN = /[^\p{L}\p{N}]+/u;

function normalizeName(name: string): string {
    return name.toLowerCase().replace(/\s+/g, ' ').trim();
}

function nameTokens(name: string): Set<string> {
    const tokens = name
        .toLowerCase()
        .split(NON_WORD_PATTERN)
        .filter((token) => token.length > 0 && !NOISE_TOKENS.has(token));
    return new Set(tokens);
}

/**
 * Kata pembeda akun aset: kata namanya yang tidak muncul di akun aset tetap
 * lain yang namanya berbeda (mis. "rafia" dipakai banyak akun, "mesin" tidak).
 */
function distinctiveTokens(
    assetAccount: AssetAccountLike,
    accounts: readonly AssetAccountLike[],
): Set<string> {
    const ownName = normalizeName(assetAccount.name);
    const otherTokens = new Set<string>();
    for (const other of strictAssetAccounts(accounts)) {
        if (normalizeName(other.name) === ownName) continue;
        for (const token of nameTokens(other.name)) otherTokens.add(token);
    }
    return new Set(
        [...nameTokens(assetAccount.name)].filter((t) => !otherTokens.has(t)),
    );
}

function scoreCandidate(
    candidate: AssetAccountLike,
    distinctive: ReadonlySet<string>,
): number {
    const tokens = nameTokens(candidate.name);
    return [...distinctive].filter((t) => tokens.has(t)).length;
}

/** Kandidat dengan skor tertinggi (> 0); seri atau nol -> undefined. */
function bestMatch<T extends AssetAccountLike>(
    candidates: readonly T[],
    distinctive: ReadonlySet<string>,
): T | undefined {
    const scored = candidates.map((c) => ({
        candidate: c,
        score: scoreCandidate(c, distinctive),
    }));
    const top = Math.max(0, ...scored.map((s) => s.score));
    if (top === 0) return undefined;
    const winners = scored.filter((s) => s.score === top);
    return winners.length === 1 ? winners[0].candidate : undefined;
}

/**
 * Akun akumulasi & biaya penyusutan yang namanya memuat kata pembeda Akun
 * Aset. Tiap sisi diputuskan sendiri: hanya diisi bila ada satu kandidat
 * dengan skor tertinggi; seri atau tidak ada -> sisi itu kosong.
 */
export function suggestPairedAccounts(
    assetAccount: AssetAccountLike,
    accounts: readonly AssetAccountLike[],
): PairedAccountIds {
    const distinctive = distinctiveTokens(assetAccount, accounts);
    const accumulated = bestMatch(
        strictAccumulatedAccounts(accounts),
        distinctive,
    );
    const expense = bestMatch(strictExpenseAccounts(accounts), distinctive);
    return {
        ...(accumulated
            ? { accumulatedDepreciationAccountId: accumulated.id }
            : {}),
        ...(expense ? { depreciationAccountId: expense.id } : {}),
    };
}
