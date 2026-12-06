import { HrdAttendanceOverview } from '@/components/hrd/dashboard/HrdAttendanceOverview';
import { ProductionSectionHeading } from './production-home-parts';

interface Props {
    /** Kepala Pabrik (audience EXECUTIVE) atau Admin; supervisor tidak. */
    isVisible: boolean;
}

/** Team attendance for Kepala Pabrik and Admin; supervisors do not see it. */
export function ExecutiveAttendanceSection({ isVisible }: Props) {
    if (!isVisible) return null;
    return (
        <section className="space-y-3" aria-label="Kehadiran tim">
            <ProductionSectionHeading>Kehadiran Tim</ProductionSectionHeading>
            <HrdAttendanceOverview showRecapLink={false} />
        </section>
    );
}
