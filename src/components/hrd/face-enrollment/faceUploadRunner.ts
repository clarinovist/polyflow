import type { FaceConfirmationReason } from '@/lib/face/enrollment-types';
import type { UploadResponse } from './faceEnrollmentApi';
import {
    CANCELLED_OUTCOME,
    UNREADABLE_MESSAGE,
    describeResult,
    type UploadOutcome,
} from './faceEnrollmentMessages';

export interface UploadDeps {
    prepare: (file: File) => Promise<File>;
    send: (
        employeeId: string,
        file: File,
        confirm: boolean,
    ) => Promise<UploadResponse>;
}

export interface UploadHooks {
    /** true = HRD memilih "Tetap simpan" untuk berkas ke-index. */
    confirm: (
        index: number,
        reasons: FaceConfirmationReason[],
    ) => Promise<boolean>;
    onStart: (index: number) => void;
    onResult: (index: number, outcome: UploadOutcome) => void;
    isCancelled: () => boolean;
}

const toOutcome = (response: UploadResponse): UploadOutcome =>
    response.ok
        ? describeResult(response.result)
        : { tone: 'error', message: response.error };

async function uploadOne(
    employeeId: string,
    file: File,
    deps: UploadDeps,
    confirm: (reasons: FaceConfirmationReason[]) => Promise<boolean>,
): Promise<UploadOutcome> {
    let prepared: File;
    try {
        prepared = await deps.prepare(file);
    } catch {
        return { tone: 'error', message: UNREADABLE_MESSAGE };
    }
    const first = await deps.send(employeeId, prepared, false);
    if (!first.ok || first.result.status !== 'NEEDS_CONFIRMATION') {
        return toOutcome(first);
    }
    if (!(await confirm(first.result.reasons))) return CANCELLED_OUTCOME;
    return toOutcome(await deps.send(employeeId, prepared, true));
}

/** Satu berkas sampai tuntas (termasuk konfirmasi) sebelum berkas berikutnya. */
export async function runFaceUploads(
    employeeId: string,
    files: readonly File[],
    deps: UploadDeps,
    hooks: UploadHooks,
): Promise<void> {
    for (const [index, file] of files.entries()) {
        if (hooks.isCancelled()) return;
        hooks.onStart(index);
        const outcome = await uploadOne(employeeId, file, deps, (reasons) =>
            hooks.confirm(index, reasons),
        );
        hooks.onResult(index, outcome);
    }
}
