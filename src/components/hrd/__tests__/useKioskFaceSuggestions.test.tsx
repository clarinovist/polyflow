// @vitest-environment jsdom

import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    suggestKioskFaces: vi.fn(),
    analyze: vi.fn(),
    dispose: vi.fn(),
    createFaceEngine: vi.fn(),
}));

vi.mock('@/actions/admin/kiosk-face', () => ({
    suggestKioskFaces: (...args: unknown[]) => mocks.suggestKioskFaces(...args),
}));
vi.mock('@/lib/face/browser/face-engine', () => ({
    createFaceEngine: () => mocks.createFaceEngine(),
}));

import {
    FACE_ANALYZE_INTERVAL_MS,
    FACE_ENGINE_RETRY_DELAYS_MS,
    FACE_ENGINE_RETRY_STEADY_MS,
    FACE_INPUT_WAIT_MS,
    FACE_SUGGESTION_CLEAR_AFTER_MISSES,
    faceEngineRetryDelayMs,
    useKioskFaceSuggestions,
} from '../useKioskFaceSuggestions';
import { FACE_DOMINANT_MAX_SECOND_AREA_RATIO } from '@/lib/face/constants';

const READING = {
    embedding: [1, 0],
    quality: 0.96,
    faceCount: 1,
    secondFaceAreaRatio: 0,
};
const SUGGESTION = { employeeId: 'e1', name: 'Budi', code: 'K1', score: 0.8 };

async function tick(times = 1) {
    for (let i = 0; i < times; i += 1) {
        await act(async () => {
            await vi.advanceTimersByTimeAsync(FACE_ANALYZE_INTERVAL_MS);
        });
    }
}

async function renderEnabled(isPaused = false) {
    const hook = renderHook(
        (props: { isPaused: boolean }) =>
            useKioskFaceSuggestions({ enabled: true, isPaused: props.isPaused }),
        { initialProps: { isPaused } },
    );
    await waitFor(() => expect(mocks.createFaceEngine).toHaveBeenCalled());
    await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
    });
    act(() => hook.result.current.attachVideo(document.createElement('video')));
    return hook;
}

describe('useKioskFaceSuggestions', () => {
    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        vi.clearAllMocks();
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        mocks.analyze.mockResolvedValue(READING);
        mocks.createFaceEngine.mockResolvedValue({
            analyze: mocks.analyze,
            dispose: mocks.dispose,
        });
        mocks.suggestKioskFaces.mockResolvedValue({
            success: true,
            data: [SUGGESTION],
        });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('does nothing when disabled (no model load, no analysis)', async () => {
        const { result } = renderHook(() =>
            useKioskFaceSuggestions({ enabled: false, isPaused: false }),
        );
        act(() => result.current.attachVideo(document.createElement('video')));
        await tick(3);

        expect(mocks.createFaceEngine).not.toHaveBeenCalled();
        expect(mocks.analyze).not.toHaveBeenCalled();
        expect(result.current.suggestions).toEqual([]);
        await expect(result.current.consumeFaceInput()).resolves.toEqual({
            outcome: 'not_requested',
        });
    });

    it('shows candidates after a frame with a recognised face', async () => {
        const { result } = await renderEnabled();
        await tick();

        expect(mocks.suggestKioskFaces).toHaveBeenCalledWith(READING.embedding);
        expect(result.current.suggestions).toEqual([SUGGESTION]);
    });

    it('stays silent (old UI) when the models fail to load', async () => {
        mocks.createFaceEngine.mockRejectedValue(new Error('timeout'));
        const { result } = renderHook(() =>
            useKioskFaceSuggestions({ enabled: true, isPaused: false }),
        );
        act(() => result.current.attachVideo(document.createElement('video')));
        await tick(2);

        expect(mocks.analyze).not.toHaveBeenCalled();
        expect(result.current.suggestions).toEqual([]);
    });

    it('retries loading the models with backoff after a failed load', async () => {
        mocks.createFaceEngine.mockRejectedValueOnce(new Error('network'));
        const { result } = renderHook(() =>
            useKioskFaceSuggestions({ enabled: true, isPaused: false }),
        );
        act(() => result.current.attachVideo(document.createElement('video')));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(mocks.createFaceEngine).toHaveBeenCalledTimes(1);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(FACE_ENGINE_RETRY_DELAYS_MS[0] - 1);
        });
        expect(mocks.createFaceEngine).toHaveBeenCalledTimes(1);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
        expect(mocks.createFaceEngine).toHaveBeenCalledTimes(2);

        // Sekarang berhasil: kandidat muncul dan tidak ada percobaan lagi.
        await tick();
        expect(result.current.suggestions).toEqual([SUGGESTION]);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(FACE_ENGINE_RETRY_STEADY_MS * 2);
        });
        expect(mocks.createFaceEngine).toHaveBeenCalledTimes(2);
    });

    it('keeps backing off while the load keeps failing', async () => {
        mocks.createFaceEngine.mockRejectedValue(new Error('offline'));
        renderHook(() => useKioskFaceSuggestions({ enabled: true, isPaused: false }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        const [first, second, third] = FACE_ENGINE_RETRY_DELAYS_MS;
        await act(async () => {
            await vi.advanceTimersByTimeAsync(first);
        });
        expect(mocks.createFaceEngine).toHaveBeenCalledTimes(2);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(second);
        });
        expect(mocks.createFaceEngine).toHaveBeenCalledTimes(3);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(third);
        });
        expect(mocks.createFaceEngine).toHaveBeenCalledTimes(4);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(FACE_ENGINE_RETRY_STEADY_MS);
        });
        expect(mocks.createFaceEngine).toHaveBeenCalledTimes(5);
    });

    it('stops retrying after unmount', async () => {
        mocks.createFaceEngine.mockRejectedValue(new Error('offline'));
        const { unmount } = renderHook(() =>
            useKioskFaceSuggestions({ enabled: true, isPaused: false }),
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(mocks.createFaceEngine).toHaveBeenCalledTimes(1);

        unmount();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(FACE_ENGINE_RETRY_STEADY_MS * 3);
        });

        expect(mocks.createFaceEngine).toHaveBeenCalledTimes(1);
    });

    it('stops retrying when the feature is switched off', async () => {
        mocks.createFaceEngine.mockRejectedValue(new Error('offline'));
        const { rerender } = renderHook(
            (props: { enabled: boolean }) =>
                useKioskFaceSuggestions({ enabled: props.enabled, isPaused: false }),
            { initialProps: { enabled: true } },
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        rerender({ enabled: false });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(FACE_ENGINE_RETRY_STEADY_MS * 3);
        });

        expect(mocks.createFaceEngine).toHaveBeenCalledTimes(1);
    });

    it('disposes an engine that finishes loading after unmount', async () => {
        let finish: (engine: unknown) => void = () => undefined;
        mocks.createFaceEngine.mockImplementation(
            () => new Promise((resolve) => (finish = resolve)),
        );
        const { unmount } = renderHook(() =>
            useKioskFaceSuggestions({ enabled: true, isPaused: false }),
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        unmount();
        finish({ analyze: mocks.analyze, dispose: mocks.dispose });

        await waitFor(() => expect(mocks.dispose).toHaveBeenCalledTimes(1));
    });

    it('does not analyse while paused and clears candidates when it pauses', async () => {
        const { result, rerender } = await renderEnabled();
        await tick();
        expect(result.current.suggestions).toHaveLength(1);

        rerender({ isPaused: true });
        await waitFor(() => expect(result.current.suggestions).toEqual([]));
        mocks.analyze.mockClear();
        await tick(2);
        expect(mocks.analyze).not.toHaveBeenCalled();
    });

    it('skips a frame while the previous inference is still running', async () => {
        let release: (value: unknown) => void = () => undefined;
        mocks.analyze.mockImplementation(
            () => new Promise((resolve) => (release = resolve)),
        );
        await renderEnabled();

        await tick(3);
        expect(mocks.analyze).toHaveBeenCalledTimes(1);
        release(READING);
    });

    it('clears candidates only after several frames without a face', async () => {
        const { result } = await renderEnabled();
        await tick();
        expect(result.current.suggestions).toHaveLength(1);

        mocks.analyze.mockResolvedValue(null);
        await tick(FACE_SUGGESTION_CLEAR_AFTER_MISSES - 1);
        expect(result.current.suggestions).toHaveLength(1);
        await tick();
        expect(result.current.suggestions).toEqual([]);
    });

    it('builds the face input at capture time with the suggestion that was shown', async () => {
        const { result } = await renderEnabled();
        await tick();
        mocks.analyze.mockClear();

        act(() => result.current.captureFaceInput());
        const captured = await result.current.consumeFaceInput();

        expect(mocks.analyze).toHaveBeenCalledTimes(1);
        expect(captured.outcome).toBe('captured');
        expect(captured.durationMs).toEqual(expect.any(Number));
        expect(captured.input).toEqual({
            embedding: READING.embedding,
            quality: READING.quality,
            suggestedEmployeeId: 'e1',
            suggestedScore: 0.8,
        });
    });

    it('keeps the shown prediction after the employee is chosen (pause) until the selfie', async () => {
        const { result, rerender } = await renderEnabled();
        await tick();

        // Karyawan dipilih -> pause; PIN lalu selfie menyusul.
        rerender({ isPaused: true });
        await waitFor(() => expect(result.current.suggestions).toEqual([]));
        act(() => result.current.captureFaceInput());
        const { input } = await result.current.consumeFaceInput();

        expect(input?.suggestedEmployeeId).toBe('e1');
        expect(input?.suggestedScore).toBe(0.8);
    });

    it('drops the previous prediction once the kiosk resumes for the next person', async () => {
        const { result, rerender } = await renderEnabled();
        await tick();
        rerender({ isPaused: true });
        rerender({ isPaused: false });
        mocks.suggestKioskFaces.mockResolvedValue({ success: true, data: [] });

        act(() => result.current.captureFaceInput());
        const { input } = await result.current.consumeFaceInput();

        expect(input?.suggestedEmployeeId).toBeNull();
        expect(input?.suggestedScore).toBeNull();
    });

    it('stops waiting for a slow face analysis so clock-in is never held up', async () => {
        const { result } = await renderEnabled();
        mocks.analyze.mockImplementation(() => new Promise(() => undefined));

        act(() => result.current.captureFaceInput());
        const pending = result.current.consumeFaceInput();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(FACE_INPUT_WAIT_MS);
        });

        await expect(pending).resolves.toEqual({ outcome: 'timeout' });
    });

    it('does not time out before the wait budget is spent', async () => {
        // Dijeda (karyawan sudah dipilih) supaya analisis berkala tidak ikut memakai mock.
        const { result } = await renderEnabled(true);
        let release: (value: unknown) => void = () => undefined;
        mocks.analyze.mockImplementation(
            () => new Promise((resolve) => (release = resolve)),
        );

        act(() => result.current.captureFaceInput());
        const pending = result.current.consumeFaceInput();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(FACE_INPUT_WAIT_MS - 200);
            release(READING);
        });

        await expect(pending).resolves.toMatchObject({ outcome: 'captured' });
    });

    it('waits 4 seconds for the face reading', () => {
        expect(FACE_INPUT_WAIT_MS).toBe(4000);
    });

    it('accepts the dominant face when a much smaller face is behind it', async () => {
        const { result } = await renderEnabled();
        mocks.analyze.mockResolvedValue({
            ...READING,
            faceCount: 3,
            secondFaceAreaRatio: FACE_DOMINANT_MAX_SECOND_AREA_RATIO,
        });

        act(() => result.current.captureFaceInput());
        const captured = await result.current.consumeFaceInput();

        expect(captured.outcome).toBe('captured');
        expect(captured.input?.embedding).toEqual(READING.embedding);
    });

    it('rejects the reading when a second face is nearly as large (multiple_faces)', async () => {
        const { result } = await renderEnabled();
        mocks.analyze.mockResolvedValue({
            ...READING,
            faceCount: 2,
            secondFaceAreaRatio: FACE_DOMINANT_MAX_SECOND_AREA_RATIO + 0.01,
        });

        act(() => result.current.captureFaceInput());
        const captured = await result.current.consumeFaceInput();

        expect(captured.outcome).toBe('multiple_faces');
        expect(captured.input).toBeUndefined();
        expect(captured.durationMs).toEqual(expect.any(Number));
    });

    it('reports no_face when the engine sees nobody', async () => {
        const { result } = await renderEnabled();
        mocks.analyze.mockResolvedValue(null);

        act(() => result.current.captureFaceInput());
        const captured = await result.current.consumeFaceInput();

        expect(captured.outcome).toBe('no_face');
        expect(captured.input).toBeUndefined();
    });

    it('reports error when the analysis rejects, without throwing', async () => {
        const { result } = await renderEnabled();
        mocks.analyze.mockRejectedValue(new Error('wasm crash'));

        act(() => result.current.captureFaceInput());

        await expect(result.current.consumeFaceInput()).resolves.toEqual({
            outcome: 'error',
        });
    });

    it('reports engine_not_ready when the model has not loaded at capture time', async () => {
        mocks.createFaceEngine.mockImplementation(() => new Promise(() => undefined));
        const { result } = renderHook(() =>
            useKioskFaceSuggestions({ enabled: true, isPaused: false }),
        );
        act(() => result.current.attachVideo(document.createElement('video')));

        act(() => result.current.captureFaceInput());

        await expect(result.current.consumeFaceInput()).resolves.toEqual({
            outcome: 'engine_not_ready',
        });
        expect(mocks.analyze).not.toHaveBeenCalled();
    });

    it('reports no_video when the camera element is gone at capture time', async () => {
        const { result } = await renderEnabled();
        act(() => result.current.attachVideo(null));

        act(() => result.current.captureFaceInput());

        await expect(result.current.consumeFaceInput()).resolves.toEqual({
            outcome: 'no_video',
        });
    });

    it('reports not_requested once cleared', async () => {
        const { result } = await renderEnabled();
        act(() => result.current.captureFaceInput());
        act(() => result.current.clearFaceInput());

        await expect(result.current.consumeFaceInput()).resolves.toEqual({
            outcome: 'not_requested',
        });
    });

    it('releases the models on unmount', async () => {
        const { unmount } = await renderEnabled();
        unmount();
        await waitFor(() => expect(mocks.dispose).toHaveBeenCalled());
    });
});

describe('faceEngineRetryDelayMs', () => {
    it('backs off 30s, 60s, 120s and then every 5 minutes', () => {
        expect([0, 1, 2, 3, 4, 50].map(faceEngineRetryDelayMs)).toEqual([
            30_000, 60_000, 120_000, 300_000, 300_000, 300_000,
        ]);
    });
});
