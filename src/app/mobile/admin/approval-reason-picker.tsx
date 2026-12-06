'use client';

import { useId, useState } from 'react';
import { cn } from '@/lib/utils/utils';
import {
    ADMIN_APPROVAL_REASON_MAX_LENGTH,
    type AdminApprovalKind,
} from '@/lib/mobile/mobile-admin-approval-model';
import {
    OTHER_REASON_CHOICE,
    REJECT_REASON_CHOICES,
    canConfirmReject,
    resolveRejectReason,
    type RejectReasonChoice,
} from './approval-deck-model';

interface ApprovalReasonPickerProps {
    kind: AdminApprovalKind;
    onConfirm: (reason: string | undefined) => void;
    onCancel: () => void;
}

export function ApprovalReasonPicker({
    kind,
    onConfirm,
    onCancel,
}: ApprovalReasonPickerProps) {
    const [choice, setChoice] = useState<RejectReasonChoice | null>(null);
    const [customText, setCustomText] = useState('');
    const headingId = useId();
    const reason = resolveRejectReason(choice, customText);
    const isOptional = kind === 'LEAVE';

    return (
        <div className="mt-5 space-y-3">
            <p id={headingId} className="text-sm font-semibold">
                Alasan penolakan{isOptional ? ' (opsional)' : ''}
            </p>
            <div
                role="group"
                aria-labelledby={headingId}
                className="flex flex-wrap gap-2"
            >
                {REJECT_REASON_CHOICES.map((option) => (
                    <button
                        key={option}
                        type="button"
                        aria-pressed={choice === option}
                        onClick={() => setChoice(option)}
                        className={cn(
                            'min-h-11 rounded-full border px-4 text-sm font-medium',
                            choice === option
                                ? 'border-brand-teal bg-brand-teal text-white'
                                : 'bg-background',
                        )}
                    >
                        {option}
                    </button>
                ))}
            </div>
            {choice === OTHER_REASON_CHOICE && (
                <textarea
                    aria-label="Alasan lainnya"
                    maxLength={ADMIN_APPROVAL_REASON_MAX_LENGTH}
                    rows={3}
                    value={customText}
                    onChange={(event) => setCustomText(event.target.value)}
                    className="w-full rounded-2xl border bg-background p-3 text-sm"
                />
            )}
            <div className="grid grid-cols-2 gap-3">
                <button
                    type="button"
                    onClick={onCancel}
                    className="min-h-12 rounded-2xl border bg-background text-sm font-semibold"
                >
                    Batal
                </button>
                <button
                    type="button"
                    disabled={!canConfirmReject(kind, reason)}
                    onClick={() => onConfirm(reason)}
                    className="min-h-12 rounded-2xl bg-brand-teal text-sm font-semibold text-white disabled:opacity-50"
                >
                    Kirim penolakan
                </button>
            </div>
        </div>
    );
}
