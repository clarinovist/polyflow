'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { runFaceBackfillChunkAction } from '@/actions/hrd/face-reference-backfill';
import {
    BackfillError,
    EMPTY_BACKFILL_REPORT,
    runFaceBackfill,
    type BackfillDeps,
    type BackfillOutcome,
    type BackfillProgress,
} from './faceReferenceBackfillRunner';

export type BackfillPhase = 'idle' | 'running' | 'done' | 'error';

export interface FaceReferenceBackfillState {
    phase: BackfillPhase;
    progress: BackfillProgress;
    outcome: BackfillOutcome | null;
    errorMessage: string | null;
}

const INITIAL_STATE: FaceReferenceBackfillState = {
    phase: 'idle',
    progress: { processed: 0, total: 0, report: EMPTY_BACKFILL_REPORT },
    outcome: null,
    errorMessage: null,
};

const UNEXPECTED_ERROR_MESSAGE = 'Proses berhenti karena galat tak terduga.';
const LEAVE_WARNING = 'Proses bangun data wajah masih berjalan.';

/** Pekerjaan berat dikerjakan server; browser hanya memanggil langkah berulang. */
const defaultDeps: BackfillDeps = {
    runChunk: (cursor) => runFaceBackfillChunkAction(cursor),
};

function describeError(error: unknown): string {
    if (error instanceof BackfillError) return error.message;
    console.warn('Bangun data wajah gagal:', error);
    return UNEXPECTED_ERROR_MESSAGE;
}

export function useFaceReferenceBackfill(deps: BackfillDeps = defaultDeps) {
    const [state, setState] = useState(INITIAL_STATE);
    const isRunningRef = useRef(false);
    const isCancelledRef = useRef(false);

    useEffect(() => {
        isCancelledRef.current = false;
        return () => {
            isCancelledRef.current = true;
        };
    }, []);

    useEffect(() => {
        if (state.phase !== 'running') return;
        const warn = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = LEAVE_WARNING;
        };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [state.phase]);

    const start = useCallback(async () => {
        if (isRunningRef.current) return;
        isRunningRef.current = true;
        setState({ ...INITIAL_STATE, phase: 'running' });
        try {
            const outcome = await runFaceBackfill(deps, {
                onProgress: (progress) => {
                    if (isCancelledRef.current) return;
                    setState((current) => ({ ...current, progress }));
                },
                isCancelled: () => isCancelledRef.current,
            });
            if (isCancelledRef.current) return;
            setState((current) => ({
                ...current,
                phase: 'done',
                progress: {
                    processed: outcome.processed,
                    total: outcome.total,
                    report: outcome.report,
                },
                outcome,
            }));
        } catch (error) {
            if (isCancelledRef.current) return;
            setState((current) => ({
                ...current,
                phase: 'error',
                errorMessage: describeError(error),
            }));
        } finally {
            isRunningRef.current = false;
        }
    }, [deps]);

    return { ...state, start, isRunning: state.phase === 'running' };
}
