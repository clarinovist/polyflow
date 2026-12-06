import { describe, expect, it } from 'vitest';
import {
    NAV_CONTAINER_CLASS,
    mobileNavLinkClass,
} from '../mobile-nav-styles';

function classesOf(className: string): string[] {
    return className.split(/\s+/);
}

describe('mobile navigation container classes', () => {
    it('gives the decision container a navy background without a top border', () => {
        const classes = classesOf(NAV_CONTAINER_CLASS.decision);
        expect(classes).toContain('bg-brand-navy-deep');
        expect(classes).toContain('border-t-0');
        expect(classes).not.toContain('bg-background');
    });

    it('gives the work container a light background with a top border', () => {
        const classes = classesOf(NAV_CONTAINER_CLASS.work);
        expect(classes).toContain('bg-background');
        expect(classes).toContain('border-t');
        expect(classes).not.toContain('bg-brand-navy-deep');
    });

    it.each(['work', 'decision'] as const)(
        'pins the %s container to the bottom above content',
        (tone) => {
            expect(classesOf(NAV_CONTAINER_CLASS[tone])).toEqual(
                expect.arrayContaining(['fixed', 'bottom-0', 'z-50']),
            );
        },
    );
});

describe('mobile navigation link classes', () => {
    it('renders the decision label white when active and muted when not', () => {
        expect(classesOf(mobileNavLinkClass('decision', true))).toContain(
            'text-white',
        );
        const inactive = classesOf(mobileNavLinkClass('decision', false));
        expect(inactive).toContain('text-white/60');
        expect(inactive).not.toContain('text-white');
    });

    it('renders the work label teal only when active', () => {
        expect(classesOf(mobileNavLinkClass('work', true))).toContain(
            'text-brand-teal',
        );
        expect(classesOf(mobileNavLinkClass('work', false))).not.toContain(
            'text-brand-teal',
        );
    });

    it.each(['work', 'decision'] as const)(
        'keeps the %s link layout identical in both states',
        (tone) => {
            const shared = ['group', 'relative', 'flex', 'flex-col', 'text-xs'];
            for (const active of [true, false]) {
                expect(classesOf(mobileNavLinkClass(tone, active))).toEqual(
                    expect.arrayContaining(shared),
                );
            }
        },
    );
});
