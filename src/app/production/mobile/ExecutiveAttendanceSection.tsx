import { HrdAttendanceOverview } from '@/components/hrd/dashboard/HrdAttendanceOverview';
import { MobileSectionHeader } from '@/components/mobile';

interface Props {
    /** Kepala Pabrik (audience EXECUTIVE) atau Admin; supervisor tidak. */
    isVisible: boolean;
}

/** Team attendance for Kepala Pabrik and Admin; supervisors do not see it. */
export function ExecutiveAttendanceSection({ isVisible }: Props) {
    if (!isVisible) return null;
    return (
        <section className="space-y-2" aria-label="Kehadiran tim">
            <MobileSectionHeader title="Kehadiran Tim" />
            <HrdAttendanceOverview showRecapLink={false} />
        </section>
    );
}
