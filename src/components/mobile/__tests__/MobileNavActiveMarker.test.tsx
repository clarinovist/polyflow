// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MobileNavActiveMarker } from '../MobileNavActiveMarker';

afterEach(cleanup);

describe('MobileNavActiveMarker', () => {
    it('draws a gold bar above the content for an active decision destination', () => {
        const { container } = render(
            <MobileNavActiveMarker tone="decision" active>
                <span>Ikon</span>
            </MobileNavActiveMarker>,
        );
        const bar = container.querySelector('span[aria-hidden="true"]');
        expect(bar?.className).toContain('bg-brand-gold-light');
        expect(screen.getByText('Ikon')).toBeTruthy();
    });

    it('renders no marker for an inactive decision destination', () => {
        const { container } = render(
            <MobileNavActiveMarker tone="decision" active={false}>
                <span>Ikon</span>
            </MobileNavActiveMarker>,
        );
        expect(container.querySelector('span[aria-hidden="true"]')).toBeNull();
        expect(screen.getByText('Ikon')).toBeTruthy();
    });

    it('wraps the content in a teal pill for an active work destination', () => {
        render(
            <MobileNavActiveMarker tone="work" active>
                <span>Ikon</span>
            </MobileNavActiveMarker>,
        );
        const pill = screen.getByText('Ikon').parentElement;
        expect(pill?.className).toContain('rounded-full');
        expect(pill?.className).toContain('bg-brand-teal/10');
    });

    it('keeps the work pill unfilled while inactive', () => {
        render(
            <MobileNavActiveMarker tone="work" active={false}>
                <span>Ikon</span>
            </MobileNavActiveMarker>,
        );
        const pill = screen.getByText('Ikon').parentElement;
        expect(pill?.className).toContain('rounded-full');
        expect(pill?.className).not.toContain('bg-brand-teal/10');
    });
});
