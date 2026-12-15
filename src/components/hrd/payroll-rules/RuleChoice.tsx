'use client';

import { useId } from 'react';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import type { RuleOption } from './rule-options';

interface RuleChoiceProps<T extends string> {
    /** Nama kelompok pilihan untuk pembaca layar. */
    legend: string;
    value: T;
    options: readonly RuleOption<T>[];
    onChange: (value: T) => void;
    disabled?: boolean;
}

/** Satu kelompok pilihan aturan: tombol radio dengan penjelasan di bawah labelnya. */
export function RuleChoice<T extends string>({
    legend,
    value,
    options,
    onChange,
    disabled = false,
}: RuleChoiceProps<T>) {
    const groupId = useId();
    const select = (next: string) => {
        const option = options.find((o) => o.value === next);
        if (option) onChange(option.value);
    };

    return (
        <fieldset className="space-y-2">
            <legend className="sr-only">{legend}</legend>
            <RadioGroup value={value} onValueChange={select} className="gap-3">
                {options.map((option) => {
                    const id = groupId + '-' + option.value;
                    return (
                        <div
                            key={option.value}
                            className="flex items-start gap-3"
                        >
                            <RadioGroupItem
                                value={option.value}
                                id={id}
                                disabled={disabled}
                                className="mt-0.5 shrink-0"
                            />
                            <div className="space-y-1">
                                <Label htmlFor={id} className="leading-5">
                                    {option.label}
                                </Label>
                                {option.description && (
                                    <p className="text-xs text-muted-foreground">
                                        {option.description}
                                    </p>
                                )}
                            </div>
                        </div>
                    );
                })}
            </RadioGroup>
        </fieldset>
    );
}
