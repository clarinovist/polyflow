import { ValidationError } from '@/lib/errors/errors';
import {
    isOverviewRangeDays,
    type OverviewRangeDays,
} from '@/services/hrd/employee-attendance-rate';

export function assertFactoryMonitorDays(
    days: unknown,
): asserts days is OverviewRangeDays {
    if (!isOverviewRangeDays(days)) {
        throw new ValidationError('Rentang hari tidak didukung');
    }
}
