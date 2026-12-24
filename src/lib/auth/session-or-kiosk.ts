import { getKioskOperatorSession } from '@/lib/auth/kiosk-operator-session';
import { requireAuth } from '@/lib/tools/auth-checks';

/**
 * Data produksi yang juga dibaca kiosk: cukup sesi PIN operator kiosk atau
 * login pengguna. Tanpa keduanya, requireAuth mengarahkan ke halaman login.
 */
export async function requireAuthOrKioskOperator(): Promise<void> {
    const operator = await getKioskOperatorSession();
    if (operator) return;
    await requireAuth();
}
