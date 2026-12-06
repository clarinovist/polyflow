import {
    DAYS_OF_COVER_ALERT_THRESHOLD,
    DAYS_OF_COVER_WINDOW_DAYS,
} from '@/lib/constants/days-of-cover';
import type { DaysOfCoverItem } from '@/services/inventory/days-of-cover';

const DAYS_FORMAT = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 1,
});
const QUANTITY_FORMAT = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 2,
});

export function MaterialDaysOfCoverCard({
    items,
}: {
    items: readonly DaysOfCoverItem[];
}) {
    return (
        <section
            aria-labelledby="material-cover-heading"
            className="space-y-3 rounded-2xl border bg-card p-4"
        >
            <div className="space-y-0.5">
                <h2
                    id="material-cover-heading"
                    className="text-sm font-semibold"
                >
                    Bahan hampir habis (&lt; {DAYS_OF_COVER_ALERT_THRESHOLD}{' '}
                    hari)
                </h2>
                <p className="text-xs text-muted-foreground">
                    Perkiraan: stok dibagi rata-rata keluar{' '}
                    {DAYS_OF_COVER_WINDOW_DAYS} hari terakhir
                </p>
            </div>
            {items.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                    Tidak ada bahan di bawah {DAYS_OF_COVER_ALERT_THRESHOLD}{' '}
                    hari.
                </p>
            ) : (
                <ul className="divide-y">
                    {items.map((item) => (
                        <li
                            key={item.productVariantId}
                            className="flex items-center justify-between gap-3 py-2.5"
                        >
                            <div className="min-w-0">
                                <p className="truncate text-sm font-medium">
                                    {item.name}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                    {item.skuCode} · stok{' '}
                                    {QUANTITY_FORMAT.format(item.stockQuantity)}{' '}
                                    {item.unit}
                                </p>
                            </div>
                            <span className="shrink-0 rounded-full bg-kiosk-stop-soft px-2.5 py-0.5 text-xs font-semibold text-kiosk-stop-ink">
                                ±{DAYS_FORMAT.format(item.daysOfCover)} hari
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
