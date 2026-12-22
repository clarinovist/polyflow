'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { MAX_HOLIDAY_NAME_LENGTH } from '@/services/hrd/company-holiday-rules';
import type { HolidayFormValues } from './holiday-labels';

interface Props {
    values: HolidayFormValues;
    dateRange: { min: string; max: string };
    onChange: (changes: Partial<HolidayFormValues>) => void;
}

function PayChoice({
    isPaid,
    onChange,
}: {
    isPaid: boolean;
    onChange: (isPaid: boolean) => void;
}) {
    return (
        <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">
                Bayaran hari libur
            </legend>
            <RadioGroup
                value={isPaid ? 'PAID' : 'UNPAID'}
                onValueChange={(value) => onChange(value === 'PAID')}
            >
                <div className="flex items-center gap-2">
                    <RadioGroupItem id="holiday-unpaid" value="UNPAID" />
                    <Label htmlFor="holiday-unpaid">Tidak dibayar</Label>
                </div>
                <div className="flex items-start gap-2">
                    <RadioGroupItem id="holiday-paid" value="PAID" />
                    <div className="grid gap-1">
                        <Label htmlFor="holiday-paid">
                            Dibayar 1x upah harian
                        </Label>
                        <p className="text-xs text-muted-foreground">
                            berlaku untuk karyawan harian
                        </p>
                    </div>
                </div>
            </RadioGroup>
        </fieldset>
    );
}

export function HolidayFields({ values, dateRange, onChange }: Props) {
    return (
        <>
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                    <Label htmlFor="holiday-date">Tanggal</Label>
                    <Input
                        id="holiday-date"
                        type="date"
                        min={dateRange.min}
                        max={dateRange.max}
                        value={values.date}
                        onChange={(e) => onChange({ date: e.target.value })}
                    />
                </div>
                <div className="grid gap-1.5">
                    <Label htmlFor="holiday-name">Nama libur</Label>
                    <Input
                        id="holiday-name"
                        value={values.name}
                        maxLength={MAX_HOLIDAY_NAME_LENGTH}
                        placeholder="Contoh: Cuti bersama"
                        onChange={(e) => onChange({ name: e.target.value })}
                    />
                </div>
            </div>
            <PayChoice
                isPaid={values.isPaid}
                onChange={(isPaid) => onChange({ isPaid })}
            />
        </>
    );
}
