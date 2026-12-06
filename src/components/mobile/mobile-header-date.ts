const MOBILE_HEADER_TIME_ZONE = 'Asia/Jakarta';

const headerDateFormatter = new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: MOBILE_HEADER_TIME_ZONE,
});

/** Tanggal pendek id-ID menurut kalender Asia/Jakarta, untuk kepala mobile. */
export function formatMobileHeaderDate(date: Date): string {
    return headerDateFormatter.format(date);
}

/** Baris identitas kepala: "<peran> · <tanggal>". */
export function buildMobileHeaderWho(role: string, date: Date): string {
    return role + ' · ' + formatMobileHeaderDate(date);
}
