'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { decideAdminApproval } from '@/actions/dashboard/mobile-admin-approvals';
import type {
    AdminApprovalDecisionValue,
    AdminApprovalItem,
} from '@/lib/mobile/mobile-admin-approval-model';
import {
    DECISION_ERROR_TOAST,
    STALE_TOAST,
    UNDO_WINDOW_MS,
} from './approval-deck-model';

export interface PendingApproval {
    item: AdminApprovalItem;
    decision: AdminApprovalDecisionValue;
    reason: string | undefined;
}

const STALE_CODE = 'STALE';

function withoutId(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
    return new Set([...ids].filter((current) => current !== id));
}

/**
 * Antrean lokal: item yang diputuskan disembunyikan dulu, lalu server dipanggil
 * setelah jeda undo. Hanya satu keputusan tertunda pada satu waktu.
 */
export function useApprovalDeck(items: readonly AdminApprovalItem[]) {
    const router = useRouter();
    const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(
        () => new Set(),
    );
    const [pending, setPending] = useState<PendingApproval | null>(null);
    const pendingRef = useRef<PendingApproval | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const visibleItems = useMemo(
        () => items.filter((item) => !hiddenIds.has(item.id)),
        [items, hiddenIds],
    );

    const hideItem = useCallback(
        (id: string) => setHiddenIds((prev) => new Set(prev).add(id)),
        [],
    );
    const showItem = useCallback(
        (id: string) => setHiddenIds((prev) => withoutId(prev, id)),
        [],
    );

    const submitDecision = useCallback(
        async (approval: PendingApproval) => {
            try {
                const result = await decideAdminApproval({
                    kind: approval.item.kind,
                    id: approval.item.id,
                    decision: approval.decision,
                    reason: approval.reason,
                });
                if (result.success) return;
                if (result.code === STALE_CODE) {
                    toast.message(STALE_TOAST);
                    router.refresh();
                    return;
                }
                showItem(approval.item.id);
                toast.error(result.error);
            } catch {
                showItem(approval.item.id);
                toast.error(DECISION_ERROR_TOAST);
            }
        },
        [router, showItem],
    );

    const clearUndoTimer = useCallback(() => {
        if (timerRef.current === null) return;
        clearTimeout(timerRef.current);
        timerRef.current = null;
    }, []);

    const flushPending = useCallback(() => {
        const current = pendingRef.current;
        if (current === null) return;
        clearUndoTimer();
        pendingRef.current = null;
        setPending(null);
        void submitDecision(current);
    }, [clearUndoTimer, submitDecision]);

    const commitDecision = useCallback(
        (
            item: AdminApprovalItem,
            decision: AdminApprovalDecisionValue,
            reason: string | undefined,
        ) => {
            flushPending();
            const next: PendingApproval = { item, decision, reason };
            pendingRef.current = next;
            setPending(next);
            hideItem(item.id);
            timerRef.current = setTimeout(flushPending, UNDO_WINDOW_MS);
        },
        [flushPending, hideItem],
    );

    const undoPending = useCallback(() => {
        const current = pendingRef.current;
        if (current === null) return;
        clearUndoTimer();
        pendingRef.current = null;
        setPending(null);
        showItem(current.item.id);
    }, [clearUndoTimer, showItem]);

    const flushRef = useRef(flushPending);
    useEffect(() => {
        flushRef.current = flushPending;
    }, [flushPending]);

    // Dipasang sekali: cleanup hanya saat unmount, bukan setiap router berganti.
    useEffect(() => {
        const flushLatest = () => flushRef.current();
        window.addEventListener('pagehide', flushLatest);
        return () => {
            window.removeEventListener('pagehide', flushLatest);
            flushLatest();
        };
    }, []);

    return { visibleItems, pending, commitDecision, undoPending };
}
