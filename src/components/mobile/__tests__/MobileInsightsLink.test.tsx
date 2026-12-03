// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MobileInsightsLink } from '../MobileInsightsLink';

afterEach(cleanup);

describe('MobileInsightsLink', () => {
    it('links the portal home to its insight page', () => {
        render(<MobileInsightsLink href="/hrd/mobile/insights" />);
        const link = screen.getByRole('link', { name: /Lihat insight/ });
        expect(link.getAttribute('href')).toBe('/hrd/mobile/insights');
    });
});
