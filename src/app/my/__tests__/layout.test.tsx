// @vitest-environment jsdom

import { Children, isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MyLayout from '../layout';
import { MobileWorkHeader } from '@/components/mobile';

const m = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock('@/lib/auth/employee-session', () => ({
    getEmployeeSession: m.session,
}));
vi.mock('@/lib/config/company', () => ({
    getCompanyConfigAsync: async () => ({ name: 'Perusahaan Contoh', logoUrl: null }),
}));
vi.mock('@/lib/core/subdomain', () => ({ extractSubdomain: () => null }));
vi.mock('@/components/employee/MyNav', () => ({ MyNav: () => null }));
vi.mock('next/headers', () => ({
    headers: async () => new Headers({ host: 'localhost:3000' }),
}));

function findHeaderProps(node: ReactNode): Record<string, unknown> | undefined {
    for (const child of Children.toArray(node)) {
        if (!isValidElement<{ children?: ReactNode }>(child)) continue;
        if (child.type === MobileWorkHeader) return child.props as Record<string, unknown>;
        const nested = findHeaderProps(child.props.children);
        if (nested) return nested;
    }
}

function findMainProps(node: ReactNode): { className?: string } | undefined {
    for (const child of Children.toArray(node)) {
        if (!isValidElement<{ children?: ReactNode; className?: string }>(child)) continue;
        if (child.type === 'main') return child.props;
        const nested = findMainProps(child.props.children);
        if (nested) return nested;
    }
}

beforeEach(() => {
    m.session.mockReset();
});

describe('My employee layout header', () => {
    it('names the employee by first name and uses the work header titles', async () => {
        m.session.mockResolvedValue({ name: 'Siti Contoh Lestari', code: 'EMP-001' });
        const tree = await MyLayout({ children: <p>Konten</p> });
        expect(findHeaderProps(tree)).toMatchObject({
            tone: 'work',
            who: 'Karyawan · Siti',
        });
        expect(findHeaderProps(tree)?.titles).toEqual(
            expect.arrayContaining([{ prefix: '/my/gaji', title: 'Gaji' }]),
        );
    });

    it('reserves room above the bottom nav below lg and drops that room from lg up', async () => {
        m.session.mockResolvedValue({ name: 'Siti Contoh Lestari', code: 'EMP-001' });
        const tree = await MyLayout({ children: <p>Konten</p> });
        const classes = findMainProps(tree)?.className?.split(/\s+/) ?? [];
        expect(classes).toEqual(
            expect.arrayContaining([
                'pb-[calc(5rem+env(safe-area-inset-bottom))]',
                'sm:pb-[calc(5rem+env(safe-area-inset-bottom))]',
                'lg:pb-6',
            ]),
        );
    });

    it('shows the tenant label instead of a name when no employee session exists', async () => {
        m.session.mockResolvedValue(null);
        const tree = await MyLayout({ children: <p>Konten</p> });
        expect(findHeaderProps(tree)).toMatchObject({ who: 'Perusahaan Contoh' });
        expect(findHeaderProps(tree)?.actions).toBeUndefined();
    });
});
