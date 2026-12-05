import { HrdAttendanceOverview } from '@/components/hrd/dashboard/HrdAttendanceOverview';
import { MobileSectionHeader } from '@/components/mobile';
import type { ProductionMobileOverview } from '@/services/production/production-mobile-dashboard-service';

interface Props {
    audience: ProductionMobileOverview['audience'];
}

/** Team attendance for Kepala Pabrik only; supervisors do not see it. */
export function ExecutiveAttendanceSection({ audience }: Props) {
    if (audience !== 'EXECUTIVE') return null;
    return (
        <section className="space-y-2" aria-label="Kehadiran tim">
            <MobileSectionHeader title="Kehadiran Tim" />
            <HrdAttendanceOverview showRecapLink={false} />
        </section>
    );
}
