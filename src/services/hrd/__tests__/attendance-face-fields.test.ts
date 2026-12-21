import { describe, expect, it } from 'vitest';
import { omitFaceFields } from '../attendance-face-fields';

describe('omitFaceFields', () => {
    it('removes both face status fields and keeps everything else', () => {
        const record = {
            id: 'r-1',
            status: 'PRESENT',
            clockInFaceStatus: 'MISMATCH',
            clockOutFaceStatus: 'NO_FACE',
        };

        expect(omitFaceFields(record)).toEqual({ id: 'r-1', status: 'PRESENT' });
    });

    it('does not mutate the input', () => {
        const record = { id: 'r-1', clockInFaceStatus: 'MATCH' };

        omitFaceFields(record);

        expect(record).toEqual({ id: 'r-1', clockInFaceStatus: 'MATCH' });
    });

    it('does not leave the keys behind as undefined properties', () => {
        const result = omitFaceFields({ id: 'r-1', clockInFaceStatus: null });

        expect(Object.keys(result)).toEqual(['id']);
    });
});
