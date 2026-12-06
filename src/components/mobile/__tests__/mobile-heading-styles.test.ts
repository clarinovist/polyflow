import { describe, expect, it } from 'vitest';
import {
    buildDecisionHeadline,
    DECISION_CLEAR_HEADLINE,
} from '../mobile-heading-styles';

const FALLBACK = 'Judul cadangan';

describe('buildDecisionHeadline', () => {
    it('counts only the available inputs when some of them are positive', () => {
        // Arrange
        const counts = [2, 3, null];

        // Act
        const headline = buildDecisionHeadline(counts, FALLBACK);

        // Assert
        expect(headline).toBe('5 hal menunggu Anda');
    });

    it('falls back to the existing title when no count is available', () => {
        expect(buildDecisionHeadline([null, undefined], FALLBACK)).toBe(FALLBACK);
        expect(buildDecisionHeadline([], FALLBACK)).toBe(FALLBACK);
    });

    it('reports all clear only when every input is a known zero', () => {
        expect(buildDecisionHeadline([0, 0], FALLBACK)).toBe(
            DECISION_CLEAR_HEADLINE,
        );
    });

    it('never claims all clear while an input is unavailable', () => {
        expect(buildDecisionHeadline([0, null], FALLBACK)).toBe(FALLBACK);
    });
});
