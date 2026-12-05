import { toast } from 'sonner';
import { describeServerActionFailure } from './server-action-errors';

const STALE_DEPLOY_TOAST_MS = 10_000;

/**
 * Shows a reload prompt when a Server Action failed because the tab predates
 * the current deploy. The server never ran the action, so nothing was saved
 * and retrying after a reload cannot double-post.
 *
 * Returns false for any other failure so the caller keeps its own message.
 */
export function toastIfStaleDeploy(error: unknown): boolean {
    const failure = describeServerActionFailure(error, '');
    if (!failure.isStaleDeploy) return false;

    toast.error(failure.message, {
        duration: STALE_DEPLOY_TOAST_MS,
        action: {
            label: 'Muat ulang',
            onClick: () => window.location.reload(),
        },
    });
    return true;
}
