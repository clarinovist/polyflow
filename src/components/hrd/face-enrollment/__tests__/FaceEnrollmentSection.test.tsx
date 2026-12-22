// @vitest-environment jsdom
import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    list: vi.fn(),
    remove: vi.fn(),
    compress: vi.fn(),
}));
vi.mock('@/actions/hrd/face-enrollment', () => ({
    listFaceEnrollmentAction: mocks.list,
    deleteHrdFacePhotoAction: mocks.remove,
}));
vi.mock('@/lib/media/compress-image', () => ({
    compressImageBlob: mocks.compress,
}));

import { FaceEnrollmentSection } from '../FaceEnrollmentSection';
import { EMPLOYEES, employee, imageFile, photo } from './faceEnrollmentFixtures';

const fetchMock = vi.fn();
const reply = (data: unknown) =>
    new Response(JSON.stringify({ success: true, data }));
const SAVED = { status: 'SAVED', removedSelfieReferences: 0 };
const NEEDS = {
    status: 'NEEDS_CONFIRMATION',
    reasons: [
        { code: 'FEW_SELFIE_MATCHES', matched: 1, total: 4 },
        { code: 'NO_HRD_MATCH' },
        { code: 'SIMILAR_OTHER_EMPLOYEE', employeeName: 'Contoh Lain' },
    ],
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    mocks.compress.mockImplementation(async (file: File) => file);
    mocks.list.mockResolvedValue({ success: true, data: EMPLOYEES });
    mocks.remove.mockResolvedValue({ success: true, data: { deleted: true } });
    fetchMock.mockImplementation(async () => reply(SAVED));
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

const renderSection = (employees = EMPLOYEES) =>
    render(<FaceEnrollmentSection initialEmployees={employees} initialError={null} />);
const choose = (name: string, ...files: string[]) =>
    fireEvent.change(screen.getByLabelText(`Berkas foto ${name}`), {
        target: { files: files.map(imageFile) },
    });
const button = (name: string | RegExp) =>
    screen.getByRole('button', { name }) as HTMLButtonElement;
const chip = (label: string) =>
    within(screen.getByRole('group', { name: 'Filter data wajah' })).getByRole(
        'button',
        { name: new RegExp(`^${label}`) },
    );

describe('FaceEnrollmentSection list', () => {
    it('summarises who has no data and shows each status', () => {
        renderSection();

        expect(screen.getByText('1 dari 3 karyawan aktif belum punya data wajah.')).toBeTruthy();
        expect(screen.getByText('Dari selfie (4)')).toBeTruthy();
        expect(screen.getByText('Foto HRD (1)')).toBeTruthy();
        expect(screen.getByAltText('Foto wajah 1 Contoh Tiga').getAttribute('src')).toBe(
            photo('p1').url,
        );
    });

    it('filters and searches', () => {
        renderSection();

        fireEvent.click(chip('Belum ada'));
        expect(screen.queryByText('Contoh Dua')).toBeNull();
        expect(screen.getByText('Contoh Satu')).toBeTruthy();

        fireEvent.click(chip('Semua'));
        fireEvent.change(screen.getByLabelText('Cari nama atau kode karyawan'), {
            target: { value: 'emp-b' },
        });
        expect(screen.getByText('Contoh Dua')).toBeTruthy();
        expect(screen.queryByText('Contoh Satu')).toBeNull();

        fireEvent.change(screen.getByLabelText('Cari nama atau kode karyawan'), {
            target: { value: 'zzz' },
        });
        expect(screen.getByText(/Tidak ada karyawan yang cocok/)).toBeTruthy();
    });

    it('disables upload at 3 photos and says why', () => {
        renderSection([
            employee({ id: 'f', name: 'Contoh Penuh', hrdPhotos: ['1', '2', '3'].map(photo) }),
        ]);

        expect(button('Upload foto Contoh Penuh').disabled).toBe(true);
        expect(screen.getByText(/Sudah 3 foto/)).toBeTruthy();
    });

    it('accepts only JPG, PNG and WebP, several at once', () => {
        renderSection();
        const input = screen.getByLabelText('Berkas foto Contoh Satu') as HTMLInputElement;

        expect(input.accept).toBe('image/jpeg,image/png,image/webp');
        expect(input.multiple).toBe(true);
    });

    it('shows a load failure as an error, not as an empty list, and can retry', async () => {
        render(<FaceEnrollmentSection initialEmployees={null} initialError="Terjadi kesalahan" />);

        expect(screen.getByRole('alert').textContent).toContain('Terjadi kesalahan');
        expect(screen.queryByText(/karyawan aktif belum punya/)).toBeNull();
        expect(screen.queryByText(/Belum ada karyawan aktif/)).toBeNull();

        fireEvent.click(button('Coba lagi'));
        await waitFor(() => expect(screen.getByText('Contoh Satu')).toBeTruthy());
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('FaceEnrollmentSection upload', () => {
    it('sends files one by one, shows each result, then refreshes the list', async () => {
        let release: (r: Response) => void = () => undefined;
        fetchMock.mockImplementationOnce(() => new Promise((r) => { release = r; }));
        renderSection();

        choose('Contoh Satu', '1.jpg', '2.jpg');
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(screen.getByText('Mengunggah foto 1 dari 2 untuk Contoh Satu...')).toBeTruthy();
        expect(button('Upload foto Contoh Dua').disabled).toBe(true);
        choose('Contoh Dua', 'x.jpg');
        expect(mocks.compress).toHaveBeenCalledTimes(1);

        await act(async () => release(reply(SAVED)));
        await waitFor(() => expect(screen.getAllByText('Tersimpan.')).toHaveLength(2));
        expect(screen.getByText('Contoh Satu: 1.jpg')).toBeTruthy();
        expect(screen.getByText('Contoh Satu: 2.jpg')).toBeTruthy();
        expect(mocks.list).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(button('Upload foto Contoh Dua').disabled).toBe(false));
    });

    it('keeps the result on screen when the employee leaves the filtered list', async () => {
        mocks.list.mockResolvedValue({
            success: true,
            data: [employee({ id: 'a', name: 'Contoh Satu', hrdPhotos: [photo('n')] })],
        });
        renderSection();
        fireEvent.click(chip('Belum ada'));

        choose('Contoh Satu', '1.jpg');

        await waitFor(() =>
            expect(screen.queryByRole('button', { name: 'Upload foto Contoh Satu' })).toBeNull(),
        );
        expect(screen.getByText('Tersimpan.')).toBeTruthy();
    });

    it('keeps the old list and shows an error when the refresh fails', async () => {
        mocks.list.mockRejectedValue(new Error('offline'));
        renderSection();

        choose('Contoh Satu', '1.jpg');

        await waitFor(() => expect(screen.getByText(/Gagal memuat daftar/)).toBeTruthy());
        expect(screen.getByText('Contoh Dua')).toBeTruthy();
    });

    it('shows a network failure as an alert', async () => {
        fetchMock.mockRejectedValue(new TypeError('offline'));
        renderSection();

        choose('Contoh Satu', '1.jpg');

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toMatch(/koneksi/i),
        );
    });
});

describe('FaceEnrollmentSection confirmation', () => {
    const confirmFlag = (call: number) =>
        (fetchMock.mock.calls[call][1].body as FormData).get('confirm');

    it('explains every reason and the consequence, naming the employee', async () => {
        fetchMock.mockImplementationOnce(async () => reply(NEEDS));
        renderSection();

        choose('Contoh Dua', '1.jpg');
        const dialog = await screen.findByRole('alertdialog');

        expect(dialog.textContent).toContain('Contoh Dua');
        expect(dialog.textContent).toContain('Hanya 1 dari 4 selfie');
        expect(dialog.textContent).toContain('berbeda dari foto HRD');
        expect(dialog.textContent).toContain('lebih mirip Contoh Lain');
        expect(dialog.textContent).toContain('akan dibuang');
        expect(document.activeElement?.textContent).toBe('Batal');
    });

    it('cancels without resending, then goes on to the next file', async () => {
        fetchMock.mockImplementationOnce(async () => reply(NEEDS));
        renderSection();

        choose('Contoh Dua', '1.jpg', '2.jpg');
        await screen.findByRole('alertdialog');
        expect(fetchMock).toHaveBeenCalledTimes(1);

        fireEvent.click(button('Batal'));

        await waitFor(() => expect(screen.getByText('Tersimpan.')).toBeTruthy());
        expect(screen.getByText('Tidak disimpan (dibatalkan).')).toBeTruthy();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(confirmFlag(1)).toBeNull();
    });

    it("resends with confirm=true on 'Tetap simpan'", async () => {
        fetchMock.mockImplementationOnce(async () => reply(NEEDS));
        renderSection();

        choose('Contoh Dua', '1.jpg');
        await screen.findByRole('alertdialog');
        fireEvent.click(button('Tetap simpan'));

        await waitFor(() => expect(screen.getByText('Tersimpan.')).toBeTruthy());
        expect(confirmFlag(1)).toBe('true');
        expect(mocks.compress).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('alertdialog')).toBeNull();
    });
});

describe('FaceEnrollmentSection delete', () => {
    const DELETE_BUTTON = 'Hapus foto 1 Contoh Tiga';

    it('asks first; cancelling deletes nothing', () => {
        renderSection();

        fireEvent.click(button(DELETE_BUTTON));
        fireEvent.click(button('Batal'));

        expect(mocks.remove).not.toHaveBeenCalled();
    });

    it('deletes once and refreshes', async () => {
        renderSection();

        fireEvent.click(button(DELETE_BUTTON));
        fireEvent.click(button('Hapus'));

        await waitFor(() => expect(screen.getByText('Foto dihapus.')).toBeTruthy());
        expect(mocks.remove).toHaveBeenCalledTimes(1);
        expect(mocks.remove).toHaveBeenCalledWith('p1');
        expect(mocks.list).toHaveBeenCalledTimes(1);
    });

    it('shows that it is working and locks the buttons while deleting', async () => {
        let release: (v: unknown) => void = () => undefined;
        mocks.remove.mockImplementation(() => new Promise((r) => { release = r; }));
        renderSection();

        fireEvent.click(button(DELETE_BUTTON));
        fireEvent.click(button('Hapus'));

        await waitFor(() => expect(screen.getByText('Menghapus foto...')).toBeTruthy());
        expect(button('Upload foto Contoh Satu').disabled).toBe(true);
        await act(async () => release({ success: true, data: { deleted: true } }));
        await waitFor(() => expect(screen.queryByText('Menghapus foto...')).toBeNull());
    });

    it.each([
        ['refused', () => mocks.remove.mockResolvedValue({ success: false, error: 'Gagal menghapus foto wajah. Coba lagi.' })],
        ['rejected', () => mocks.remove.mockRejectedValue(new Error('offline'))],
    ])('shows an alert when deletion is %s', async (_label, arrange) => {
        arrange();
        renderSection();

        fireEvent.click(button(DELETE_BUTTON));
        fireEvent.click(button('Hapus'));

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain('Gagal menghapus'),
        );
    });
});
