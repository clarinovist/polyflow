/**
 * Gaya judul portal HP mode keputusan (mockup Ruang Kerja, 6 Des).
 */

/**
 * H1 route tetap lewat MobileSectionHeader level 1 agar guard rute
 * (audited-route-semantics) lolos; gaya judul besar ditimpa lewat class ini.
 */
export const ROUTE_HEADING_CLASS =
    'px-0 py-0 [&>h1]:text-xl [&>h1]:font-bold [&>h1]:normal-case [&>h1]:tracking-normal [&>h1]:text-foreground [&>h1]:tabular-nums';

export const DECISION_CLEAR_HEADLINE = 'Semua beres hari ini';
const DECISION_COUNT_SUFFIX = 'hal menunggu Anda';

/**
 * Judul H1 = jumlah hal yang menunggu Anda, hanya dari angka yang sudah dimuat.
 * Null berarti tidak tersedia (bukan nol); judul cadangan dipakai bila tidak ada
 * angka sama sekali, atau bila total nol tetapi ada input yang tidak tersedia.
 */
export function buildDecisionHeadline(
    counts: ReadonlyArray<number | null | undefined>,
    fallback: string,
): string {
    const known = counts.filter(
        (count): count is number => typeof count === 'number',
    );
    if (known.length === 0) return fallback;
    const total = known.reduce((sum, count) => sum + count, 0);
    if (total > 0) return `${total} ${DECISION_COUNT_SUFFIX}`;
    return known.length === counts.length ? DECISION_CLEAR_HEADLINE : fallback;
}
