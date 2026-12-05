// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
    useMonitorRequest,
    type MonitorActionResult,
} from '../useMonitorRequest';

const LOAD_ERROR = 'Gagal memuat';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return { promise, resolve };
}

describe('useMonitorRequest', () => {
    it('loads the data for the argument it was given', async () => {
        const loader = vi.fn(
            async (days: number): Promise<MonitorActionResult<string>> => ({
                success: true,
                data: `hari ${days}`,
            }),
        );
        const { result } = renderHook(() =>
            useMonitorRequest(loader, 30, LOAD_ERROR),
        );

        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(loader).toHaveBeenCalledWith(30);
        expect(result.current.data).toBe('hari 30');
        expect(result.current.error).toBeNull();
    });

    it('drops a late response from an older request', async () => {
        const first = deferred<MonitorActionResult<string>>();
        const second = deferred<MonitorActionResult<string>>();
        const loader = vi.fn((days: number) =>
            days === 7 ? first.promise : second.promise,
        );
        const { result, rerender } = renderHook(
            ({ days }: { days: number }) =>
                useMonitorRequest(loader, days, LOAD_ERROR),
            { initialProps: { days: 7 } },
        );

        rerender({ days: 30 });
        await act(async () => {
            second.resolve({ success: true, data: 'tiga puluh hari' });
        });
        await act(async () => {
            first.resolve({ success: true, data: 'tujuh hari' });
        });

        expect(result.current.data).toBe('tiga puluh hari');
        expect(result.current.isLoading).toBe(false);
    });

    it('uses the server message, or the fallback when the message is empty', async () => {
        const loader = vi.fn(
            async (): Promise<MonitorActionResult<string>> => ({
                success: false,
                error: '',
            }),
        );
        const { result } = renderHook(() =>
            useMonitorRequest(loader, 7, LOAD_ERROR),
        );

        await waitFor(() => expect(result.current.error).toBe(LOAD_ERROR));
        expect(result.current.data).toBeNull();
    });

    it('reports the fallback message when the request throws', async () => {
        const loader = vi.fn(
            async (): Promise<MonitorActionResult<string>> => {
                throw new Error('network');
            },
        );
        const { result } = renderHook(() =>
            useMonitorRequest(loader, 7, LOAD_ERROR),
        );

        await waitFor(() => expect(result.current.error).toBe(LOAD_ERROR));
        expect(result.current.isLoading).toBe(false);
    });

    it('reloads the same argument when retry is called', async () => {
        const loader = vi.fn(
            async (): Promise<MonitorActionResult<string>> => ({
                success: true,
                data: 'ok',
            }),
        );
        const { result } = renderHook(() =>
            useMonitorRequest(loader, 90, LOAD_ERROR),
        );
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        act(() => result.current.retry());

        await waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
        expect(loader).toHaveBeenLastCalledWith(90);
    });
});
