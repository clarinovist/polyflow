import { describe, expect, it, vi } from 'vitest';
import { recipeSqlHash } from '../recipe-sql';
import {
    isRecipeAllowedFor,
    splitRequiredResources,
    toApprovedRecipe,
    type ApprovedRecipe,
} from '../recipe-store';

vi.mock('@/lib/core/prisma', () => ({ getMainPrisma: () => ({}) }));

const params = [{ name: 'dari', type: 'date', label: 'Dari', required: true }];
const sql = 'SELECT count(*) FROM "SalesOrder" WHERE "orderDate" >= :dari';

function approvedRecipe(overrides: Partial<ApprovedRecipe> = {}): ApprovedRecipe {
    return {
        name: 'jumlah_so',
        title: 'Jumlah SO',
        description: 'Jumlah sales order.',
        requiredResource: '/sales/orders',
        sensitivity: 'normal',
        autoApproved: false,
        sqlTemplate: sql,
        params: params as never,
        maxRows: 50,
        ...overrides,
    };
}

function userWith(allowedResources: string[] | 'ALL') {
    return { userId: 'u1', tenantId: 't1', roles: [], allowedResources } as never;
}

describe('isRecipeAllowedFor', () => {
    it('requires every listed resource, not just one of them', () => {
        const recipe = approvedRecipe({ requiredResource: '/sales/orders,/warehouse/inventory' });
        expect(isRecipeAllowedFor(recipe, userWith(['/sales/orders']))).toBe(false);
        expect(isRecipeAllowedFor(recipe, userWith(['/sales/orders', '/warehouse']))).toBe(true);
    });

    it('denies a recipe with no resource, even for a user with full access', () => {
        const recipe = approvedRecipe({ requiredResource: ' , ' });
        expect(isRecipeAllowedFor(recipe, userWith('ALL'))).toBe(false);
    });

    it('still applies the financial policy that requires /finance', () => {
        const recipe = approvedRecipe({ sensitivity: 'financial' });
        expect(isRecipeAllowedFor(recipe, userWith(['/sales/orders']))).toBe(false);
        expect(isRecipeAllowedFor(recipe, userWith(['/sales/orders', '/finance']))).toBe(true);
    });
});

describe('splitRequiredResources', () => {
    it('trims parts and drops empty ones', () => {
        expect(splitRequiredResources(' /sales/orders , ,/finance ')).toEqual(['/sales/orders', '/finance']);
    });
});

describe('toApprovedRecipe', () => {
    function storedRow(overrides: Record<string, unknown> = {}) {
        return {
            status: 'APPROVED',
            sqlHash: recipeSqlHash(sql, params as never),
            paramsSchema: params,
            sqlTemplate: sql,
            sensitivity: 'normal',
            name: 'jumlah_so',
            title: 'Jumlah SO',
            description: 'Jumlah sales order.',
            requiredResource: '/sales/orders',
            maxRows: 50,
            reviewedBy: 'auto-jev',
            ...overrides,
        } as never;
    }

    it('marks a recipe approved by the JEV gate as auto-approved', () => {
        expect(toApprovedRecipe(storedRow())?.autoApproved).toBe(true);
    });

    it('marks a recipe approved by a super-admin as not auto-approved', () => {
        expect(toApprovedRecipe(storedRow({ reviewedBy: 'user-1' }))?.autoApproved).toBe(false);
    });
});
