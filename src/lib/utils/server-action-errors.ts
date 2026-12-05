/**
 * Turns a thrown Server Action failure into a user-facing message.
 *
 * A deploy replaces the server's action IDs, so a tab that was opened before
 * the deploy fails with "Failed to find Server Action". Operators previously
 * read that as "the operation is broken", which hid the real blocker behind a
 * stale page. Surface the recoverable cause instead of a generic failure.
 */
export interface ServerActionFailure {
    message: string;
    isStaleDeploy: boolean;
    isNetworkError: boolean;
}

// Server log: "Failed to find Server Action". Browser (Next 16): an
// UnrecognizedActionError whose message says the action "was not found on the
// server". Match both so a stale tab is recognised wherever it is caught.
const STALE_DEPLOY_PATTERNS: readonly RegExp[] = [
    /Failed to find Server Action/i,
    /Server Action "[^"]*" was not found on the server/i,
    /failed-to-find-server-action/i,
];

function isStaleDeployError(error: unknown, raw: string): boolean {
    if (error instanceof Error && error.name === 'UnrecognizedActionError') {
        return true;
    }
    return STALE_DEPLOY_PATTERNS.some((pattern) => pattern.test(raw));
}

export function describeServerActionFailure(
    error: unknown,
    fallback: string,
): ServerActionFailure {
    const raw = error instanceof Error ? error.message : String(error ?? '');

    if (isStaleDeployError(error, raw)) {
        return {
            message:
                'Halaman ini masih memakai versi aplikasi lama karena baru ada pembaruan. Muat ulang halaman (F5) lalu coba lagi.',
            isStaleDeploy: true,
            isNetworkError: false,
        };
    }

    if (/fetch|network|NetworkError/i.test(raw)) {
        return {
            message: 'Koneksi gagal. Cek koneksi internet lalu coba lagi.',
            isStaleDeploy: false,
            isNetworkError: true,
        };
    }

    return {
        message: fallback,
        isStaleDeploy: false,
        isNetworkError: false,
    };
}
