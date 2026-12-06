'use client';

import type { AdminApprovalItem } from '@/lib/mobile/mobile-admin-approval-model';
import { ApprovalCard } from './approval-deck-card';
import { DECK_EMPTY_HINT, DECK_EMPTY_TITLE } from './approval-deck-model';
import { ApprovalUndoBar } from './approval-undo-bar';
import { useApprovalDeck } from './use-approval-deck';

interface ApprovalDeckProps {
    items: readonly AdminApprovalItem[];
}

/** Kartu persetujuan satu per satu untuk PR dan izin (beranda admin HP). */
export function ApprovalDeck({ items }: ApprovalDeckProps) {
    const { visibleItems, pending, commitDecision, undoPending } =
        useApprovalDeck(items);
    const [top] = visibleItems;

    return (
        <section aria-label="Persetujuan dari HP" className="space-y-3">
            {top ? (
                <ApprovalCard
                    key={top.id}
                    item={top}
                    total={visibleItems.length}
                    onCommit={(decision, reason) =>
                        commitDecision(top, decision, reason)
                    }
                />
            ) : (
                <div className="rounded-2xl border bg-card p-4">
                    <p className="text-sm font-semibold">{DECK_EMPTY_TITLE}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                        {DECK_EMPTY_HINT}
                    </p>
                </div>
            )}
            {pending && (
                <ApprovalUndoBar
                    key={pending.item.id}
                    pending={pending}
                    onUndo={undoPending}
                />
            )}
        </section>
    );
}
