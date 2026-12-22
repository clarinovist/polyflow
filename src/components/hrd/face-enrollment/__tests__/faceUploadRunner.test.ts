import { describe, expect, it, vi } from 'vitest';
import type { FaceEnrollmentResult } from '@/lib/face/enrollment-types';
import { runFaceUploads } from '../faceUploadRunner';
import type { UploadOutcome } from '../faceEnrollmentMessages';
import { imageFile } from './faceEnrollmentFixtures';

const saved = (removed = 0) => ({
    ok: true as const,
    result: { status: 'SAVED', removedSelfieReferences: removed } as FaceEnrollmentResult,
});
const status = (result: FaceEnrollmentResult) => ({ ok: true as const, result });
const needsConfirm = status({
    status: 'NEEDS_CONFIRMATION',
    reasons: [{ code: 'NO_HRD_MATCH' }],
});

function setup() {
    const outcomes: UploadOutcome[] = [];
    const deps = {
        prepare: vi.fn(async (file: File) => new File([file], `kecil-${file.name}`)),
        send: vi.fn().mockResolvedValue(saved()),
    };
    const hooks = {
        confirm: vi.fn().mockResolvedValue(true),
        onStart: vi.fn(),
        onResult: vi.fn((_index: number, outcome: UploadOutcome) => {
            outcomes.push(outcome);
        }),
        isCancelled: vi.fn(() => false),
    };
    const run = (...names: string[]) =>
        runFaceUploads('a', names.map(imageFile), deps, hooks);
    return { deps, hooks, outcomes, run };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('runFaceUploads', () => {
    it('does not touch the next file until the current one is answered', async () => {
        const { deps, run } = setup();
        let release: (v: unknown) => void = () => undefined;
        deps.send.mockImplementationOnce(() => new Promise((r) => { release = r; }));

        const done = run('1.jpg', '2.jpg');
        await flush();
        expect(deps.prepare).toHaveBeenCalledTimes(1);
        expect(deps.send).toHaveBeenCalledTimes(1);

        release(saved());
        await done;
        expect(deps.send).toHaveBeenCalledTimes(2);
        expect(deps.send.mock.calls.map((c) => c[1].name)).toEqual(['kecil-1.jpg', 'kecil-2.jpg']);
    });

    it('reports an unreadable file, sends nothing for it, and continues', async () => {
        const { deps, outcomes, run } = setup();
        deps.prepare.mockRejectedValueOnce(new Error('decode'));

        await run('1.heic', '2.jpg');

        expect(outcomes[0]).toEqual({ tone: 'error', message: 'Foto tidak dapat dibaca, pakai JPG/PNG.' });
        expect(outcomes[1].tone).toBe('success');
        expect(deps.send).toHaveBeenCalledTimes(1);
    });

    it.each([
        [{ status: 'NO_FACE' }, /dekat.*depan.*terang/i],
        [{ status: 'MULTIPLE_FACES' }, /lebih dari satu wajah/i],
        [{ status: 'UNREADABLE' }, /tidak dapat dibaca/i],
        [{ status: 'DUPLICATE' }, /sudah pernah/i],
        [{ status: 'LIMIT_REACHED' }, /sudah ada 3 foto/i],
        [{ status: 'SAVED', removedSelfieReferences: 0 }, /^Tersimpan\.$/],
        [{ status: 'SAVED', removedSelfieReferences: 2 }, /2 referensi selfie.*dibuang/i],
    ] as const)('explains %o', async (result, pattern) => {
        const { deps, outcomes, run } = setup();
        deps.send.mockResolvedValue(status(result));

        await run('1.jpg');

        expect(outcomes[0].message).toMatch(pattern);
        expect(outcomes[0].tone).toBe(result.status === 'SAVED' ? 'success' : 'error');
    });

    it('shows a send error and continues', async () => {
        const { deps, outcomes, run } = setup();
        deps.send.mockResolvedValueOnce({ ok: false, error: 'Sesi berakhir.' });

        await run('1.jpg', '2.jpg');

        expect(outcomes.map((o) => o.message)).toEqual(['Sesi berakhir.', 'Tersimpan.']);
    });

    it('resends the same compressed file with confirm after HRD agrees', async () => {
        const { deps, hooks, outcomes, run } = setup();
        deps.send.mockResolvedValueOnce(needsConfirm);

        await run('1.jpg');

        expect(hooks.confirm).toHaveBeenCalledWith(0, [{ code: 'NO_HRD_MATCH' }]);
        expect(deps.prepare).toHaveBeenCalledTimes(1);
        expect(deps.send.mock.calls[1][1]).toBe(deps.send.mock.calls[0][1]);
        expect(deps.send.mock.calls.map((c) => c[2])).toEqual([false, true]);
        expect(outcomes[0].tone).toBe('success');
    });

    it('holds the queue while waiting, and skips the file when HRD cancels', async () => {
        const { deps, hooks, outcomes, run } = setup();
        deps.send.mockResolvedValueOnce(needsConfirm);
        let answer: (v: boolean) => void = () => undefined;
        hooks.confirm.mockImplementationOnce(() => new Promise((r) => { answer = r; }));

        const done = run('1.jpg', '2.jpg');
        await flush();
        expect(deps.prepare).toHaveBeenCalledTimes(1);

        answer(false);
        await done;
        expect(outcomes[0]).toEqual({ tone: 'warning', message: 'Tidak disimpan (dibatalkan).' });
        expect(deps.send.mock.calls.map((c) => c[2])).toEqual([false, false]);
    });

    it('does not loop when the confirmed request still asks to confirm', async () => {
        const { deps, hooks, outcomes, run } = setup();
        deps.send.mockResolvedValue(needsConfirm);

        await run('1.jpg');

        expect(deps.send).toHaveBeenCalledTimes(2);
        expect(hooks.confirm).toHaveBeenCalledTimes(1);
        expect(outcomes[0].tone).toBe('error');
    });

    it('stops sending once cancelled', async () => {
        const { deps, hooks, run } = setup();
        hooks.isCancelled.mockReturnValueOnce(false).mockReturnValue(true);

        await run('1.jpg', '2.jpg');

        expect(deps.send).toHaveBeenCalledTimes(1);
    });
});
