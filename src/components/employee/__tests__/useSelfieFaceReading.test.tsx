// @vitest-environment jsdom

import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    analyze: vi.fn(),
    dispose: vi.fn(),
    createFaceEngine: vi.fn(),
}));

vi.mock('@/lib/face/browser/face-engine', () => ({
    createFaceEngine: () => mocks.createFaceEngine(),
}));

import {
    SELFIE_FACE_WAIT_MS,
    useSelfieFaceReading,
} from '../useSelfieFaceReading';

const READING = { embedding: [1, 0], quality: 0.96, faceCount: 1 };

async function renderLoaded(enabled = true) {
    const hook = renderHook(
        (props: { enabled: boolean }) => useSelfieFaceReading(props),
        { initialProps: { enabled } },
    );
    const video = document.createElement('video');
    act(() => hook.result.current.attachVideo(video));
    act(() => {
        video.dispatchEvent(new Event('playing'));
    });
    return hook;
}

async function engineReady() {
    await waitFor(() => expect(mocks.createFaceEngine).toHaveBeenCalled());
    await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
    });
}

function setDeviceMemory(value: number | undefined) {
    Object.defineProperty(navigator, 'deviceMemory', {
        value,
        configurable: true,
    });
}

describe('useSelfieFaceReading', () => {
    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        vi.clearAllMocks();
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        setDeviceMemory(undefined);
        mocks.analyze.mockResolvedValue(READING);
        mocks.createFaceEngine.mockResolvedValue({
            analyze: mocks.analyze,
            dispose: mocks.dispose,
        });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('does nothing when disabled (no model load, no analysis)', async () => {
        const { result } = await renderLoaded(false);
        act(() => result.current.captureFace());

        expect(mocks.createFaceEngine).not.toHaveBeenCalled();
        expect(mocks.analyze).not.toHaveBeenCalled();
        await expect(result.current.consumeFace()).resolves.toBeUndefined();
    });

    it('does not load the model while the video element exists but the camera is not playing', async () => {
        const { result } = renderHook(() => useSelfieFaceReading({ enabled: true }));
        const video = document.createElement('video');
        act(() => result.current.attachVideo(video));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(100);
        });
        expect(mocks.createFaceEngine).not.toHaveBeenCalled();

        act(() => {
            video.dispatchEvent(new Event('playing'));
        });
        await waitFor(() => expect(mocks.createFaceEngine).toHaveBeenCalledTimes(1));
    });

    it('does not load the model when no video element is ever attached', async () => {
        renderHook(() => useSelfieFaceReading({ enabled: true }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(100);
        });

        expect(mocks.createFaceEngine).not.toHaveBeenCalled();
    });

    it('skips model loading on low-memory devices (deviceMemory < 2)', async () => {
        setDeviceMemory(1);
        const { result } = await renderLoaded();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(100);
        });
        act(() => result.current.captureFace());

        expect(mocks.createFaceEngine).not.toHaveBeenCalled();
        await expect(result.current.consumeFace()).resolves.toBeUndefined();
    });

    it('still loads when deviceMemory is exactly 2 or unknown', async () => {
        setDeviceMemory(2);
        await renderLoaded();
        await waitFor(() => expect(mocks.createFaceEngine).toHaveBeenCalledTimes(1));
    });

    it('returns {embedding, quality} for exactly one face, without faceCount', async () => {
        const { result } = await renderLoaded();
        await engineReady();

        act(() => result.current.captureFace());
        await expect(result.current.consumeFace()).resolves.toEqual({
            embedding: READING.embedding,
            quality: READING.quality,
        });
        expect(mocks.analyze).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['no face', null],
        ['two faces', { ...READING, faceCount: 2 }],
    ])('returns {noFace:true} for %s (model ran)', async (_label, reading) => {
        mocks.analyze.mockResolvedValue(reading);
        const { result } = await renderLoaded();
        await engineReady();

        act(() => result.current.captureFace());

        await expect(result.current.consumeFace()).resolves.toEqual({ noFace: true });
    });

    it('returns undefined when the model is not ready at capture time', async () => {
        mocks.createFaceEngine.mockImplementation(() => new Promise(() => undefined));
        const { result } = await renderLoaded();
        await waitFor(() => expect(mocks.createFaceEngine).toHaveBeenCalled());

        act(() => result.current.captureFace());

        expect(mocks.analyze).not.toHaveBeenCalled();
        await expect(result.current.consumeFace()).resolves.toBeUndefined();
    });

    it('returns undefined (fail-open) when model loading fails', async () => {
        mocks.createFaceEngine.mockRejectedValue(new Error('diblokir'));
        const { result } = await renderLoaded();
        await waitFor(() => expect(console.warn).toHaveBeenCalled());

        act(() => result.current.captureFace());

        await expect(result.current.consumeFace()).resolves.toBeUndefined();
    });

    it('returns undefined and warns when analysis throws', async () => {
        mocks.analyze.mockRejectedValue(new Error('wasm crash'));
        const { result } = await renderLoaded();
        await engineReady();

        act(() => result.current.captureFace());

        await expect(result.current.consumeFace()).resolves.toBeUndefined();
        expect(console.warn).toHaveBeenCalled();
    });

    it('stops waiting after the limit so clock-in is never held up', async () => {
        const { result } = await renderLoaded();
        await engineReady();
        mocks.analyze.mockImplementation(() => new Promise(() => undefined));

        act(() => result.current.captureFace());
        const pending = result.current.consumeFace();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(SELFIE_FACE_WAIT_MS);
        });

        await expect(pending).resolves.toBeUndefined();
    });

    it('forgets the captured face once cleared (retake / after clock-in)', async () => {
        const { result } = await renderLoaded();
        await engineReady();
        act(() => result.current.captureFace());
        act(() => result.current.clearFace());

        await expect(result.current.consumeFace()).resolves.toBeUndefined();
    });

    it('keeps the model after the video element is detached (selfie preview)', async () => {
        const { result } = await renderLoaded();
        await engineReady();

        act(() => result.current.attachVideo(null));

        expect(mocks.dispose).not.toHaveBeenCalled();
    });

    it('does not analyse when the video element is gone at capture time', async () => {
        const { result } = await renderLoaded();
        await engineReady();
        act(() => result.current.attachVideo(null));

        act(() => result.current.captureFace());

        expect(mocks.analyze).not.toHaveBeenCalled();
    });

    it('releases the model on unmount', async () => {
        const { unmount } = await renderLoaded();
        await engineReady();

        unmount();

        await waitFor(() => expect(mocks.dispose).toHaveBeenCalled());
    });

    it('releases the model when the flag turns off', async () => {
        const { rerender } = await renderLoaded();
        await engineReady();

        rerender({ enabled: false });

        await waitFor(() => expect(mocks.dispose).toHaveBeenCalled());
    });
});
