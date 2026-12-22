import { Skeleton } from '@/components/ui/skeleton';

const PLACEHOLDER_ROWS = [0, 1, 2];

export function HolidaysSkeleton() {
    return (
        <div role="status" className="space-y-3">
            <span className="sr-only">Memuat daftar libur…</span>
            {PLACEHOLDER_ROWS.map((row) => (
                <Skeleton key={row} className="h-28 w-full" />
            ))}
        </div>
    );
}
