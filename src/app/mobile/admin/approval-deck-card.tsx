'use client';

import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatRupiah, cn } from '@/lib/utils/utils';
import type {
    AdminApprovalDecisionValue,
    AdminApprovalItem,
} from '@/lib/mobile/mobile-admin-approval-model';
import { ApprovalReasonPicker } from './approval-reason-picker';
import {
    FLY_OUT_MS,
    KIND_LABELS,
    cardTransform,
    flyOutOffset,
    prefersReducedMotion,
    resolveSwipeIntent,
    swipeHintStrength,
} from './approval-deck-model';

interface ApprovalCardProps {
    item: AdminApprovalItem;
    total: number;
    onCommit: (
        decision: AdminApprovalDecisionValue,
        reason: string | undefined,
    ) => void;
}

export function ApprovalCard({ item, total, onCommit }: ApprovalCardProps) {
    const [offsetX, setOffsetX] = useState(0);
    const [isDragging, setIsDragging] = useState(false);
    const [flyingTo, setFlyingTo] = useState<AdminApprovalDecisionValue | null>(
        null,
    );
    const [isPickingReason, setIsPickingReason] = useState(false);
    const dragStartRef = useRef<number | null>(null);

    const startDecision = (
        decision: AdminApprovalDecisionValue,
        reason: string | undefined,
    ) => {
        if (flyingTo !== null) return;
        if (prefersReducedMotion()) {
            onCommit(decision, reason);
            return;
        }
        setFlyingTo(decision);
        setOffsetX(flyOutOffset(decision));
        setTimeout(() => onCommit(decision, reason), FLY_OUT_MS);
    };

    const requestDecision = (decision: AdminApprovalDecisionValue) => {
        if (flyingTo !== null) return;
        setOffsetX(0);
        if (decision === 'REJECT') {
            setIsPickingReason(true);
            return;
        }
        startDecision('APPROVE', undefined);
    };

    const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
        if (flyingTo !== null || isPickingReason) return;
        dragStartRef.current = event.clientX;
        setIsDragging(true);
        event.currentTarget.setPointerCapture?.(event.pointerId);
    };

    const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
        const start = dragStartRef.current;
        if (start === null) return;
        setOffsetX(event.clientX - start);
    };

    const handlePointerEnd = (event: PointerEvent<HTMLElement>) => {
        const start = dragStartRef.current;
        dragStartRef.current = null;
        setIsDragging(false);
        if (start === null) return;
        const intent = resolveSwipeIntent(event.clientX - start);
        if (intent === null) {
            setOffsetX(0);
            return;
        }
        requestDecision(intent);
    };

    const handlePointerCancel = () => {
        dragStartRef.current = null;
        setIsDragging(false);
        setOffsetX(0);
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'ArrowRight') requestDecision('APPROVE');
        if (event.key === 'ArrowLeft') requestDecision('REJECT');
    };

    const approveHint = offsetX > 0 ? swipeHintStrength(offsetX) : 0;
    const rejectHint = offsetX < 0 ? swipeHintStrength(offsetX) : 0;

    return (
        <article
            tabIndex={0}
            onKeyDown={handleKeyDown}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerCancel}
            style={{ transform: cardTransform(offsetX) }}
            className={cn(
                'relative touch-pan-y select-none rounded-3xl border bg-card p-5 shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-brand-teal',
                !isDragging &&
                    'transition-transform duration-200 ease-out motion-reduce:transition-none',
            )}
        >
            <span
                aria-hidden="true"
                style={{ opacity: rejectHint }}
                className="pointer-events-none absolute left-4 top-4 rounded-lg bg-kiosk-stop-soft px-2 py-1 text-xs font-bold text-kiosk-stop-ink"
            >
                TOLAK
            </span>
            <span
                aria-hidden="true"
                style={{ opacity: approveHint }}
                className="pointer-events-none absolute right-4 top-4 rounded-lg bg-kiosk-go-soft px-2 py-1 text-xs font-bold text-kiosk-go-ink"
            >
                SETUJUI
            </span>

            <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-brand-teal dark:text-brand-teal-light">
                    {KIND_LABELS[item.kind]}
                </p>
                <p className="font-mono text-xs tabular-nums text-muted-foreground">
                    {`1 dari ${total}`}
                </p>
            </div>
            {item.urgent && (
                <span className="mt-2 inline-flex rounded-full bg-kiosk-warn-soft px-2.5 py-1 text-xs font-semibold text-kiosk-warn-ink">
                    Mendesak
                </span>
            )}
            <h3 className="mt-2 break-words text-lg font-bold">{item.title}</h3>
            {item.amount !== null && (
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                    {formatRupiah(item.amount)}
                </p>
            )}
            <p className="mt-1 text-sm text-muted-foreground">
                {item.subtitle}
            </p>

            {isPickingReason ? (
                <ApprovalReasonPicker
                    kind={item.kind}
                    onConfirm={(reason) => startDecision('REJECT', reason)}
                    onCancel={() => setIsPickingReason(false)}
                />
            ) : (
                <div className="mt-5 grid grid-cols-2 gap-3">
                    <button
                        type="button"
                        onClick={() => requestDecision('REJECT')}
                        className="min-h-12 rounded-2xl border bg-background text-sm font-semibold"
                    >
                        Tolak
                    </button>
                    <button
                        type="button"
                        onClick={() => requestDecision('APPROVE')}
                        className="min-h-12 rounded-2xl bg-brand-teal text-sm font-semibold text-white"
                    >
                        Setujui
                    </button>
                </div>
            )}
        </article>
    );
}
