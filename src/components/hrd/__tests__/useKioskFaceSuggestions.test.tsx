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
    FACE_INPUT_WAIT_MS,
    FACE_SUGGESTION_CLEAR_AFTER_MISSES,
    useKioskFaceSuggestions,
} from '../useKioskFaceSuggestions';

const READING = { embedding: [1, 0], quality: 0.96, faceCount: 1 };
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
        await expect(result.current.consumeFaceInput()).resolves.toBeUndefined();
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
        const input = await result.current.consumeFaceInput();

        expect(mocks.analyze).toHaveBeenCalledTimes(1);
        expect(input).toEqual({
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
        const input = await result.current.consumeFaceInput();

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
        const input = await result.current.consumeFaceInput();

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

        await expect(pending).resolves.toBeUndefined();
    });

    it('registers nothing unless exactly one face is in view', async () => {
        const { result } = await renderEnabled();
        mocks.analyze.mockResolvedValue({ ...READING, faceCount: 2 });

        act(() => result.current.captureFaceInput());
        await expect(result.current.consumeFaceInput()).resolves.toBeUndefined();

        mocks.analyze.mockResolvedValue(null);
        act(() => result.current.captureFaceInput());
        await expect(result.current.consumeFaceInput()).resolves.toBeUndefined();
    });

    it('forgets the captured face once cleared', async () => {
        const { result } = await renderEnabled();
        act(() => result.current.captureFaceInput());
        act(() => result.current.clearFaceInput());

        await expect(result.current.consumeFaceInput()).resolves.toBeUndefined();
    });

    it('releases the models on unmount', async () => {
        const { unmount } = await renderEnabled();
        unmount();
        await waitFor(() => expect(mocks.dispose).toHaveBeenCalled());
    });
});
