'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteHrdFacePhotoAction } from '@/actions/hrd/face-enrollment';
import type { FaceEnrollmentEmployee } from '@/lib/face/enrollment-types';
import { prepareFacePhoto, sendFacePhoto } from './faceEnrollmentApi';
import type { UploadOutcome } from './faceEnrollmentMessages';
import { runFaceUploads, type UploadDeps } from './faceUploadRunner';
import { useConfirmRequest } from './useConfirmRequest';

export interface ResultItem extends UploadOutcome {
    id: string;
    label: string;
}

const UPLOAD_DEPS: UploadDeps = {
    prepare: prepareFacePhoto,
    send: sendFacePhoto,
};
const DELETE_FAILED_MESSAGE = 'Gagal menghapus foto wajah. Coba lagi.';

async function deletePhoto(photoId: string): Promise<UploadOutcome> {
    try {
        const result = await deleteHrdFacePhotoAction(photoId);
        return result.success
            ? { tone: 'success', message: 'Foto dihapus.' }
            : { tone: 'error', message: result.error };
    } catch {
        return { tone: 'error', message: DELETE_FAILED_MESSAGE };
    }
}

/** Satu pekerjaan (unggah atau hapus) pada satu waktu; klik ganda diabaikan. */
function useExclusiveTask() {
    const lockRef = useRef(false);
    const [isBusy, setIsBusy] = useState(false);
    const run = useCallback(async (task: () => Promise<void>) => {
        if (lockRef.current) return;
        lockRef.current = true;
        setIsBusy(true);
        try {
            await task();
        } finally {
            lockRef.current = false;
            setIsBusy(false);
        }
    }, []);
    return { isBusy, run };
}

function useIsUnmountedRef() {
    const ref = useRef(false);
    useEffect(() => {
        ref.current = false;
        return () => {
            ref.current = true;
        };
    }, []);
    return ref;
}

function useResultList() {
    const [results, setResults] = useState<ResultItem[]>([]);
    const addResult = useCallback((label: string, outcome: UploadOutcome) => {
        setResults((current) => [
            ...current,
            { ...outcome, label, id: `${current.length}-${label}` },
        ]);
    }, []);
    const clearResults = useCallback(() => setResults([]), []);
    return { results, addResult, clearResults };
}

/**
 * Hasil disimpan di sini (bukan di baris karyawan) supaya tetap terlihat
 * walau barisnya hilang dari filter sesudah daftar disegarkan.
 */
export function useFaceEnrollmentActions(refresh: () => Promise<void>) {
    const { results, addResult, clearResults } = useResultList();
    const [progress, setProgress] = useState<string | null>(null);
    const { isBusy, run } = useExclusiveTask();
    const { request, ask, settle } = useConfirmRequest();
    const isUnmountedRef = useIsUnmountedRef();

    const upload = (employee: FaceEnrollmentEmployee, files: File[]) =>
        run(async () => {
            const { id, name } = employee;
            clearResults();
            await runFaceUploads(id, files, UPLOAD_DEPS, {
                confirm: (index, reasons) =>
                    ask({
                        employeeName: name,
                        fileName: files[index].name,
                        reasons,
                    }),
                onStart: (index) =>
                    setProgress(
                        `Mengunggah foto ${index + 1} dari ${files.length} untuk ${name}...`,
                    ),
                onResult: (index, outcome) =>
                    addResult(`${name}: ${files[index].name}`, outcome),
                isCancelled: () => isUnmountedRef.current,
            });
            setProgress(null);
            await refresh();
        });

    const remove = (employeeName: string, photoId: string) =>
        run(async () => {
            clearResults();
            setProgress('Menghapus foto...');
            addResult(employeeName, await deletePhoto(photoId));
            setProgress(null);
            await refresh();
        });

    return { results, progress, isBusy, upload, remove, request, settle };
}
