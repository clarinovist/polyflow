'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils/utils';
import type { PendingApproval } from './use-approval-deck';
import { DECISION_LABELS, UNDO_WINDOW_MS } from './approval-deck-model';

interface ApprovalUndoBarProps {
    pending: PendingApproval;
    onUndo: () => void;
}

export function ApprovalUndoBar({ pending, onUndo }: ApprovalUndoBarProps) {
    const [isDraining, setIsDraining] = useState(false);

    useEffect(() => {
        const timer = setTimeout(() => setIsDraining(true), 0);
        return () => clearTimeout(timer);
    }, []);

    return (
        <div role="status" className="rounded-2xl border bg-card p-4">
            <div className="flex items-center justify-between gap-3">
                <p className="min-w-0 truncate text-sm font-semibold">
                    {`${DECISION_LABELS[pending.decision]}: ${pending.item.title}`}
                </p>
                <button
                    type="button"
                    onClick={onUndo}
                    className="min-h-11 shrink-0 rounded-xl px-3 text-sm font-semibold text-brand-teal dark:text-brand-teal-light"
                >
                    Batalkan
                </button>
            </div>
            <div
                aria-hidden="true"
                className="mt-3 h-1 w-full overflow-hidden rounded-full bg-muted"
            >
                <div
                    style={{ transitionDuration: `${UNDO_WINDOW_MS}ms` }}
                    className={cn(
                        'h-full w-full origin-left bg-brand-teal ease-linear transition-transform motion-reduce:transition-none',
                        isDraining ? 'scale-x-0' : 'scale-x-100',
                    )}
                />
            </div>
        </div>
    );
}
