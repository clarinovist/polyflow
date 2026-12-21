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

const mocks = vi.hoisted(() => ({
    list: vi.fn(),
    save: vi.fn(),
    createFaceEngine: vi.fn(),
    analyzeImage: vi.fn(),
    dispose: vi.fn(),
    loadSelfieBitmap: vi.fn(),
}));

vi.mock('@/actions/hrd/face-reference-backfill', () => ({
    listFaceBackfillCandidatesAction: () => mocks.list(),
    saveFaceBackfillBatchAction: (items: unknown) => mocks.save(items),
}));
vi.mock('@/lib/face/browser/face-engine', () => ({
    createFaceEngine: () => mocks.createFaceEngine(),
}));
vi.mock('@/lib/face/browser/load-selfie-bitmap', () => ({
    loadSelfieBitmap: (url: string) => mocks.loadSelfieBitmap(url),
}));

import { FaceReferenceBackfill } from '../FaceReferenceBackfill';

const BUTTON = /Bangun data wajah dari selfie lama/;
const LISTING = {
    candidates: [
        {
            employeeId: 'e1',
            employeeName: 'Budi',
            photoUrls: ['/api/images/t/attendance/e1/a.jpg', '/api/images/t/attendance/e1/b.jpg'],
        },
    ],
    employeeCount: 1,
    photoCount: 2,
    isPartial: false,
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.list.mockResolvedValue({ success: true, data: LISTING });
    mocks.save.mockResolvedValue({
        success: true,
        data: { saved: 2, alreadySaved: 0, rejectedInconsistent: 0, rejectedInvalid: 0 },
    });
    mocks.analyzeImage.mockResolvedValue({ embedding: [1, 0], quality: 0.9, faceCount: 1 });
    mocks.dispose.mockResolvedValue(undefined);
    mocks.createFaceEngine.mockResolvedValue({
        analyzeImage: mocks.analyzeImage,
        dispose: mocks.dispose,
    });
    mocks.loadSelfieBitmap.mockResolvedValue({ close: vi.fn() });
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('FaceReferenceBackfill', () => {
    it('explains what it does and does not touch anything until clicked', () => {
        render(<FaceReferenceBackfill />);

        expect(screen.getByText(/jangan tutup halaman/i)).toBeTruthy();
        expect(screen.getByText(/data pribadi/i)).toBeTruthy();
        expect(mocks.list).not.toHaveBeenCalled();
        expect(mocks.createFaceEngine).not.toHaveBeenCalled();
    });

    it('runs, shows the summary, and re-enables the button when done', async () => {
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));

        await waitFor(() => expect(screen.getByText(/Selesai\./)).toBeTruthy());
        expect(screen.getByText(/2 wajah tersimpan/)).toBeTruthy();
        expect(mocks.save).toHaveBeenCalledTimes(1);
        expect(
            (screen.getByRole('button', { name: BUTTON }) as HTMLButtonElement).disabled,
        ).toBe(false);
    });

    it('disables the button and shows x / y progress while running', async () => {
        let release: (v: unknown) => void = () => undefined;
        mocks.analyzeImage
            .mockResolvedValueOnce({ embedding: [1, 0], quality: 0.9, faceCount: 1 })
            .mockImplementationOnce(
                () => new Promise((resolve) => { release = resolve; }),
            );
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));

        await waitFor(() => expect(screen.getByText('1 / 2 foto')).toBeTruthy());
        expect(
            (screen.getByRole('button', { name: /Memproses/ }) as HTMLButtonElement).disabled,
        ).toBe(true);

        await act(async () => {
            release({ embedding: [1, 0], quality: 0.9, faceCount: 1 });
        });
        await waitFor(() => expect(screen.getByText(/Selesai\./)).toBeTruthy());
    });

    it('shows the reload hint when the model cannot be loaded', async () => {
        mocks.createFaceEngine.mockRejectedValue(new Error('blocked'));
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain('Muat ulang halaman'),
        );
        expect(
            (screen.getByRole('button', { name: BUTTON }) as HTMLButtonElement).disabled,
        ).toBe(false);
    });

    it('shows the server error when the listing is refused', async () => {
        mocks.list.mockResolvedValue({ success: false, error: 'Unauthorized: Hanya admin atau HRD' });
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain('Unauthorized'),
        );
    });

    it('says so when there is nothing new to process', async () => {
        mocks.list.mockResolvedValue({
            success: true,
            data: { candidates: [], employeeCount: 0, photoCount: 0, isPartial: false },
        });
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));

        await waitFor(() =>
            expect(screen.getByText(/Tidak ada selfie baru/)).toBeTruthy(),
        );
        expect(mocks.createFaceEngine).not.toHaveBeenCalled();
    });

    it('warns before leaving the page only while running', async () => {
        let release: (v: unknown) => void = () => undefined;
        mocks.analyzeImage.mockImplementation(
            () => new Promise((resolve) => { release = resolve; }),
        );
        render(<FaceReferenceBackfill />);

        fireEvent.click(screen.getByRole('button', { name: BUTTON }));
        await waitFor(() => expect(mocks.analyzeImage).toHaveBeenCalled());
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);

        mocks.analyzeImage.mockResolvedValue({ embedding: [1, 0], quality: 0.9, faceCount: 1 });
        await act(async () => {
            release({ embedding: [1, 0], quality: 0.9, faceCount: 1 });
        });
        await waitFor(() => expect(screen.getByText(/Selesai\./)).toBeTruthy());
        const after = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(after);
        expect(after.defaultPrevented).toBe(false);
    });
});
