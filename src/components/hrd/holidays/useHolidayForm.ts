'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import {
    createCompanyHoliday,
    updateCompanyHoliday,
} from '@/actions/hrd/company-holidays';
import type { CompanyHolidayView } from '@/services/hrd/company-holiday-service';
import { holidayFormProblems, type HolidayFormValues } from './holiday-labels';

const SAVE_FAILED = 'Gagal menyimpan libur. Coba lagi.';

function initialValues(holiday: CompanyHolidayView | null): HolidayFormValues {
    return {
        date: holiday?.date ?? '',
        name: holiday?.name ?? '',
        isPaid: holiday?.isPaid ?? false,
        employeeIds: holiday?.employees.map((e) => e.id) ?? [],
    };
}

export function useHolidayForm(
    holiday: CompanyHolidayView | null,
    today: string,
    onSaved: () => void,
) {
    const [values, setValues] = useState(() => initialValues(holiday));
    const [hasTried, setHasTried] = useState(false);
    const [pending, startTransition] = useTransition();
    const problems = holidayFormProblems(values, today);

    const change = (changes: Partial<HolidayFormValues>) =>
        setValues((current) => ({ ...current, ...changes }));

    const submit = () => {
        setHasTried(true);
        if (pending || problems.length > 0) return;
        const input = { ...values, name: values.name.trim() };
        startTransition(async () => {
            try {
                const res = holiday
                    ? await updateCompanyHoliday(holiday.id, input)
                    : await createCompanyHoliday(input);
                if (!res.success) {
                    toast.error(res.error ?? SAVE_FAILED);
                    return;
                }
                toast.success('Libur disimpan');
                onSaved();
            } catch {
                toast.error(SAVE_FAILED);
            }
        });
    };

    return {
        values,
        change,
        submit,
        pending,
        problems: hasTried ? problems : [],
    };
}
