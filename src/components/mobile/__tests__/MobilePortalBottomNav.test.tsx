// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobilePortalBottomNav } from '../MobilePortalBottomNav';
import { getMobilePortalByPath } from '@/lib/mobile/mobile-portal-registry';

const nav = vi.hoisted(() => ({ pathname: '/finance/mobile' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

const PORTALS = ['finance', 'hrd', 'production', 'purchasing'] as const;

afterEach(cleanup);

describe('mobile portal navigation without an Insight tab', () => {
    it.each(PORTALS)('%s bottom nav no longer links to insights', (portal) => {
        nav.pathname = `/${portal}/mobile`;
        render(<MobilePortalBottomNav portal={portal} />);
        const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
        expect(hrefs).not.toContain(`/${portal}/mobile/insights`);
        expect(hrefs).toContain(`/${portal}/mobile`);
    });

    it.each(PORTALS)('%s keeps "Hari Ini" active while reading insights', (portal) => {
        nav.pathname = `/${portal}/mobile/insights`;
        render(<MobilePortalBottomNav portal={portal} />);
        const home = screen
            .getAllByRole('link')
            .find((a) => a.getAttribute('href') === `/${portal}/mobile`);
        expect(home?.getAttribute('aria-current')).toBe('page');
    });

    it.each(PORTALS)('%s home page links to its insight page', (portal) => {
        const home = readFileSync(join(process.cwd(), `src/app/${portal}/mobile/page.tsx`), 'utf8');
        expect(home).toContain(`<MobileInsightsLink href="/${portal}/mobile/insights" />`);
    });

    it.each(PORTALS)('%s registry navigation drops insights but keeps its work queue', (portal) => {
        const definition = getMobilePortalByPath(`/${portal}/mobile`);
        expect(definition?.path).toBe(`/${portal}/mobile`);
        const paths = (definition?.navigation ?? []).map((item) => item.path);
        expect(paths).not.toContain(`/${portal}/mobile/insights`);
        expect(paths).toContain(`/${portal}/mobile`);
        expect(paths.some((p) => p.startsWith(`/${portal}/mobile/`))).toBe(true);
    });
});

describe('decision navigation active marker', () => {
    it.each(PORTALS)('%s marks only the current destination with aria-current and the gold bar', (portal) => {
        nav.pathname = `/${portal}/mobile`;
        render(<MobilePortalBottomNav portal={portal} />);
        const links = screen.getAllByRole('link');
        const currentLinks = links.filter((link) => link.getAttribute('aria-current') === 'page');
        expect(currentLinks).toHaveLength(1);
        for (const link of links) {
            const hasGoldBar = link.querySelector('span.bg-brand-gold-light') !== null;
            expect(hasGoldBar).toBe(link === currentLinks[0]);
        }
    });
});
