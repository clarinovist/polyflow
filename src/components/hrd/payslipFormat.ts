/** Format tampilan murni untuk layar gaji (locale id-ID); aman di server maupun client. */

const IDR_FORMAT = new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
});

const WEEK_DATE_FORMAT = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
});

export function formatIdr(n: number): string {
    return IDR_FORMAT.format(n);
}

/** Selisih bertanda, mis. pembulatan total: "+Rp 600" atau "-Rp 400". */
export function formatSignedIdr(n: number): string {
    return n > 0 ? `+${formatIdr(n)}` : formatIdr(n);
}

/**
 * Tanggal batas minggu gajian. Batas minggu disimpan sebagai tanggal UTC, jadi
 * diformat di UTC supaya tidak bergeser sehari di zona server atau perangkat.
 */
export function formatWeekDate(d: Date | string | number): string {
    return WEEK_DATE_FORMAT.format(new Date(d));
}
