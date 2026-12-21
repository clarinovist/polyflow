// @vitest-environment jsdom

import {
    render,
    screen,
    waitFor,
    cleanup,
    act,
    fireEvent,
} from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({ runChunk: vi.fn() }));

vi.mock('@/actions/hrd/face-reference-backfill', () => ({
    runFaceBackfillChunkAction: (cursor: unknown) => mocks.runChunk(cursor),
}));

import { FaceReferenceBackfill } from '../FaceReferenceBackfill';

const BUTTON = /Bangun data wajah dari selfie lama/;
const REPORT = {
    saved: 2,
    alreadySaved: 0,
    rejectedInconsistent: 0,
    rejectedInvalid: 0,
    noFace: 0,
    failedPhotos: 0,
};
const DONE = {
    report: REPORT,
    processedPhotos: 2,
    remainingPhotos: 0,
    nextCursor: null,
    isDone: true,
    isPartial: false,
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.runChunk.mockResolvedValue({ success: true, data: DONE });
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('FaceReferenceBackfill', () => {
    it('explains what it does and calls nothing until clicked', () => {
        render(<FaceReferenceBackfill />);

        expect(screen.getByText(/jangan tutup halaman/i)).toBeTruthy();
        expect(screen.getByText(/data pribadi/i)).toBeTruthy();
        expect(mocks.runChunk).not.toHaveBeenCalled();
    });

    it('runs, shows the summary, and re-enables the button when done', async () => {
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));

        await waitFor(() => expect(screen.getByText(/Selesai\./)).toBeTruthy());
        expect(screen.getByText(/2 wajah tersimpan/)).toBeTruthy();
        expect(mocks.runChunk).toHaveBeenCalledTimes(1);
        expect(mocks.runChunk).toHaveBeenCalledWith(null);
        expect(
            (screen.getByRole('button', { name: BUTTON }) as HTMLButtonElement).disabled,
        ).toBe(false);
    });

    it('loops over server steps with the cursor and shows x / y progress while running', async () => {
        let release: (v: unknown) => void = () => undefined;
        mocks.runChunk
            .mockResolvedValueOnce({
                success: true,
                data: {
                    ...DONE,
                    processedPhotos: 20,
                    remainingPhotos: 20,
                    nextCursor: { employeeName: 'Budi', employeeId: 'e1' },
                    isDone: false,
                },
            })
            .mockImplementationOnce(
                () => new Promise((resolve) => { release = resolve; }),
            );
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));

        await waitFor(() => expect(screen.getByText('20 / 40 foto')).toBeTruthy());
        expect(
            (screen.getByRole('button', { name: /Memproses/ }) as HTMLButtonElement).disabled,
        ).toBe(true);
        expect(mocks.runChunk).toHaveBeenLastCalledWith({
            employeeName: 'Budi',
            employeeId: 'e1',
        });

        await act(async () => {
            release({ success: true, data: { ...DONE, processedPhotos: 20 } });
        });
        await waitFor(() => expect(screen.getByText(/Selesai\./)).toBeTruthy());
    });

    it('shows the server error when the first step is refused', async () => {
        mocks.runChunk.mockResolvedValue({
            success: false,
            error: 'Unauthorized: Hanya admin atau HRD',
        });
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain('Unauthorized'),
        );
        expect(
            (screen.getByRole('button', { name: BUTTON }) as HTMLButtonElement).disabled,
        ).toBe(false);
    });

    it('shows a mid-run failure next to the summary of what was saved', async () => {
        mocks.runChunk
            .mockResolvedValueOnce({
                success: true,
                data: {
                    ...DONE,
                    nextCursor: { employeeName: 'Budi', employeeId: 'e1' },
                    remainingPhotos: 4,
                    isDone: false,
                },
            })
            .mockResolvedValueOnce({
                success: false,
                error: 'Gagal menyimpan data wajah. Coba lagi.',
            });
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain('Gagal menyimpan'),
        );
        expect(screen.getByText(/2 wajah tersimpan/)).toBeTruthy();
    });

    it('says so when there is nothing new to process', async () => {
        mocks.runChunk.mockResolvedValue({
            success: true,
            data: { ...DONE, report: { ...REPORT, saved: 0 }, processedPhotos: 0 },
        });
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));

        await waitFor(() =>
            expect(screen.getByText(/Tidak ada selfie baru/)).toBeTruthy(),
        );
    });

    it('invites a re-run when the listing was cut short', async () => {
        mocks.runChunk.mockResolvedValue({
            success: true,
            data: { ...DONE, isPartial: true },
        });
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));

        await waitFor(() =>
            expect(screen.getByText(/Jalankan lagi/)).toBeTruthy(),
        );
    });

    it('warns before leaving the page only while running', async () => {
        let release: (v: unknown) => void = () => undefined;
        mocks.runChunk.mockImplementation(
            () => new Promise((resolve) => { release = resolve; }),
        );
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));
        await waitFor(() => expect(mocks.runChunk).toHaveBeenCalled());
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);

        await act(async () => {
            release({ success: true, data: DONE });
        });
        await waitFor(() => expect(screen.getByText(/Selesai\./)).toBeTruthy());
        const after = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(after);
        expect(after.defaultPrevented).toBe(false);
    });
});
