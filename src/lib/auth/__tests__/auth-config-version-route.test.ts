import { describe, expect, it } from 'vitest';
import { authConfig } from '@/auth.config';

type Authorized = (params: unknown) => unknown;
const authorized = authConfig.callbacks!.authorized as unknown as Authorized;

function request(pathname: string) {
    return {
        auth: null,
        request: {
            nextUrl: new URL(`https://pabrik.polyflow.uk${pathname}`),
            headers: new Headers({ host: 'pabrik.polyflow.uk' }),
        },
    };
}

describe('authorized() for the deployment version probe', () => {
    it('lets session-less kiosk and /my tabs read /api/version', () => {
        expect(authorized(request('/api/version'))).toBe(true);
    });
});
