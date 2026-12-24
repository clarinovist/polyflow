import { describe, expect, it } from 'vitest';
import { AuthorizationError } from '@/lib/errors/errors';
import {
    assertHasAnyRole,
    EMPLOYEE_EDITOR_ROLES,
    EMPLOYEE_PERSONAL_DATA_ROLES,
    PRODUCTION_REPORT_ROLES,
    SHIFT_EDITOR_ROLES,
    STOCK_OPERATOR_ROLES,
} from '../role-guards';

describe('konstanta peran', () => {
    it('sesuai keputusan pemilik', () => {
        expect(EMPLOYEE_EDITOR_ROLES).toEqual(['HRD', 'PRODUCTION']);
        expect(SHIFT_EDITOR_ROLES).toEqual(['HRD', 'PRODUCTION', 'PLANNING']);
        expect(STOCK_OPERATOR_ROLES).toEqual([
            'WAREHOUSE',
            'PRODUCTION',
            'PLANNING',
        ]);
        expect(PRODUCTION_REPORT_ROLES).toEqual(['PRODUCTION', 'PLANNING']);
        expect(EMPLOYEE_PERSONAL_DATA_ROLES).toEqual([
            'HRD',
            'FINANCE',
            'PRODUCTION',
        ]);
    });
});

describe('assertHasAnyRole', () => {
    const run = (user: Parameters<typeof assertHasAnyRole>[0]) => () =>
        assertHasAnyRole(user, ['WAREHOUSE'], 'Khusus gudang.');

    it('meloloskan peran utama atau peran tambahan yang diizinkan', () => {
        expect(run({ role: 'WAREHOUSE' })).not.toThrow();
        expect(run({ role: 'SALES', roles: ['WAREHOUSE'] })).not.toThrow();
    });

    it('selalu meloloskan ADMIN', () => {
        expect(run({ role: 'ADMIN' })).not.toThrow();
    });

    it('melempar AuthorizationError dengan pesan yang diberikan', () => {
        expect(run({ role: 'SALES' })).toThrow(AuthorizationError);
        expect(run({ role: 'SALES' })).toThrow('Khusus gudang.');
        expect(run(null)).toThrow(AuthorizationError);
    });
});
