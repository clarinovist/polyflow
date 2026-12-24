import { headers } from 'next/headers';
import { clientIpFromHeaders } from './client-ip-from-headers';

/** Best-effort client address behind the nginx proxy. Use for rate limiting only. */
export async function getClientIp(fallback = '127.0.0.1'): Promise<string> {
    return clientIpFromHeaders(await headers(), fallback);
}
