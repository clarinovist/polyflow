import type { AssistantResponse } from './assistant-types';

const RECORDED_NOTICE =
    'Laporan dugaan bug tercatat untuk ditinjau admin (Admin > Help > Conversations). Tim support masih perlu memverifikasinya; hubungi admin/support bila mendesak.';
const NOT_SAVED_NOTICE =
    'Laporan belum tersimpan lengkap. Simpan detail reproduksi dan hubungi admin/support.';

/**
 * Notice shown under an escalated answer. Suspected-bug reports are reviewed
 * from the saved conversation in the admin help pages; nothing is sent to an
 * external channel. Delivery metadata stays separate from the saved answer.
 */
export async function assistantBugReportNotice(
    response: AssistantResponse,
    interactionId: string | null,
    _identity: { tenantId?: string; userId: string },
): Promise<string | undefined> {
    if (response.disposition !== 'ESCALATE' || !response.safety.allowed)
        return undefined;
    if (
        !interactionId ||
        !response.conversationId ||
        response.historySaved !== true
    ) {
        return NOT_SAVED_NOTICE;
    }
    return RECORDED_NOTICE;
}
