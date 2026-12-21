'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { suggestKioskFaces } from '@/actions/admin/kiosk-face';
import { FACE_DOMINANT_MAX_SECOND_AREA_RATIO } from '@/lib/face/constants';
import type { FaceCaptureOutcome, KioskFaceInput } from '@/lib/face/face-input';
import type { FaceSuggestion } from '@/lib/face/matcher';
import type { FaceEngine, FaceReading } from '@/lib/face/browser/face-engine';

/** Frame dianalisis kira-kira sekali per detik. */
export const FACE_ANALYZE_INTERVAL_MS = 1000;
/** Kandidat dihapus setelah sekian frame berturut-turut tanpa wajah. */
export const FACE_SUGGESTION_CLEAR_AFTER_MISSES = 3;
/**
 * Batas menunggu hasil wajah saat Masuk (dihitung setelah selfie terunggah;
 * inferensi sudah mulai sejak selfie diambil). Lewat batas = absen jalan tanpa
 * data wajah; absen tidak boleh tertahan oleh inferensi yang lambat atau macet.
 */
export const FACE_INPUT_WAIT_MS = 4000;
/** Jeda sebelum mencoba memuat model lagi setelah gagal: 30 dtk, 1 mnt, 2 mnt. */
export const FACE_ENGINE_RETRY_DELAYS_MS: readonly number[] = [
    30_000, 60_000, 120_000,
];
/** Setelah jadwal di atas habis, coba lagi sekali tiap 5 menit. */
export const FACE_ENGINE_RETRY_STEADY_MS = 300_000;

/** Jeda sebelum percobaan muat ke-(attempt + 1); attempt mulai dari 0. */
export function faceEngineRetryDelayMs(attempt: number): number {
    return FACE_ENGINE_RETRY_DELAYS_MS[attempt] ?? FACE_ENGINE_RETRY_STEADY_MS;
}

/** Hasil pengambilan wajah untuk satu Masuk, termasuk alasan bila tidak ada. */
export interface FaceCaptureResult {
    input?: KioskFaceInput;
    outcome: FaceCaptureOutcome;
    /** Milidetik dari selfie diambil sampai hasil siap, bila diketahui. */
    durationMs?: number;
}

const NOT_REQUESTED: FaceCaptureResult = { outcome: 'not_requested' };
const TIMED_OUT: FaceCaptureResult = { outcome: 'timeout' };

interface Options {
    enabled: boolean;
    /** true saat karyawan sudah dipilih / sedang memproses: analisis berhenti. */
    isPaused: boolean;
}

export interface KioskFaceSuggestionsApi {
    suggestions: FaceSuggestion[];
    /** Callback ref untuk elemen video kamera (LiveSelfieCapture.onVideoElement). */
    attachVideo: (video: HTMLVideoElement | null) => void;
    /** Ambil wajah dari frame kamera saat selfie diambil (untuk pendaftaran). */
    captureFaceInput: () => void;
    /**
     * Hasil captureFaceInput. `input` kosong bila tidak ada wajah yang layak;
     * `outcome` menjelaskan sebabnya (untuk telemetri, bukan untuk UI).
     */
    consumeFaceInput: () => Promise<FaceCaptureResult>;
    clearFaceInput: () => void;
}

interface ShownSuggestion {
    employeeId: string;
    score: number;
}

/**
 * Wajah terbesar yang jauh lebih besar dari wajah lain dianggap orang di depan
 * kiosk. Aturannya ada supaya wajah orang lain (antrean di belakang) tidak
 * tersimpan atas nama karyawan ini; orang di belakang tampak jauh lebih kecil.
 */
function isDominantFace(reading: FaceReading): boolean {
    return (
        reading.faceCount === 1 ||
        reading.secondFaceAreaRatio <= FACE_DOMINANT_MAX_SECOND_AREA_RATIO
    );
}

function toCaptureResult(
    reading: FaceReading | null,
    shown: ShownSuggestion | null,
    durationMs: number,
): FaceCaptureResult {
    if (!reading) return { outcome: 'no_face', durationMs };
    if (!isDominantFace(reading))
        return { outcome: 'multiple_faces', durationMs };
    return {
        outcome: 'captured',
        durationMs,
        input: {
            embedding: reading.embedding,
            quality: reading.quality,
            suggestedEmployeeId: shown?.employeeId ?? null,
            suggestedScore: shown?.score ?? null,
        },
    };
}

/**
 * Saran nama dari wajah. Gagal memuat model / timeout -> diam (UI lama utuh).
 * Model dimuat malas lewat import dinamis, hanya bila fitur menyala.
 */
export function useKioskFaceSuggestions({
    enabled,
    isPaused,
}: Options): KioskFaceSuggestionsApi {
    const [suggestions, setSuggestions] = useState<FaceSuggestion[]>([]);
    const engineRef = useRef<FaceEngine | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const isBusyRef = useRef(false);
    const missesRef = useRef(0);
    const isPausedRef = useRef(isPaused);
    const shownRef = useRef<ShownSuggestion | null>(null);
    const pendingInputRef = useRef<Promise<FaceCaptureResult> | null>(null);

    useEffect(() => {
        isPausedRef.current = isPaused;
        missesRef.current = 0;
        if (isPaused) {
            // Kandidat disembunyikan, tetapi prediksi yang sempat tampil dibekukan
            // sampai selfie diambil: itu yang dibandingkan dengan hasil PIN di log.
            setSuggestions([]);
            return;
        }
        // Lanjut ke orang berikutnya: prediksi orang sebelumnya dibuang.
        shownRef.current = null;
    }, [isPaused]);

    useEffect(() => {
        if (!enabled) return;
        let isCancelled = false;
        let loaded: FaceEngine | null = null;
        let retryTimer: ReturnType<typeof setTimeout> | undefined;
        let failedAttempts = 0;
        // Gagal memuat (jaringan putus, timeout) tidak boleh mematikan fitur
        // sampai halaman dimuat ulang: coba lagi dengan jeda yang makin panjang.
        const load = () => {
            void import('@/lib/face/browser/face-engine')
                .then(({ createFaceEngine }) => createFaceEngine())
                .then((engine) => {
                    if (isCancelled) {
                        void engine.dispose();
                        return;
                    }
                    loaded = engine;
                    engineRef.current = engine;
                })
                .catch((error: unknown) => {
                    console.warn('Saran wajah gagal dimuat:', error);
                    if (isCancelled) return;
                    retryTimer = setTimeout(
                        load,
                        faceEngineRetryDelayMs(failedAttempts),
                    );
                    failedAttempts += 1;
                });
        };
        load();
        return () => {
            isCancelled = true;
            clearTimeout(retryTimer);
            engineRef.current = null;
            void loaded?.dispose();
        };
    }, [enabled]);

    const analyzeOnce = useCallback(async () => {
        const engine = engineRef.current;
        const video = videoRef.current;
        if (!engine || !video || isBusyRef.current) return;
        if (isPausedRef.current || document.hidden) return;
        isBusyRef.current = true;
        try {
            const reading = await engine.analyze(video);
            if (isPausedRef.current) return;
            if (!reading) {
                missesRef.current += 1;
                if (missesRef.current >= FACE_SUGGESTION_CLEAR_AFTER_MISSES) {
                    shownRef.current = null;
                    setSuggestions([]);
                }
                return;
            }
            missesRef.current = 0;
            const response = await suggestKioskFaces(reading.embedding);
            if (isPausedRef.current || !response.success) return;
            const top = response.data[0];
            shownRef.current = top
                ? { employeeId: top.employeeId, score: top.score }
                : null;
            setSuggestions(response.data);
        } catch (error) {
            console.warn('Analisis wajah gagal:', error);
        } finally {
            isBusyRef.current = false;
        }
    }, []);

    useEffect(() => {
        if (!enabled) return;
        const timer = setInterval(
            () => void analyzeOnce(),
            FACE_ANALYZE_INTERVAL_MS,
        );
        return () => clearInterval(timer);
    }, [enabled, analyzeOnce]);

    const attachVideo = useCallback((video: HTMLVideoElement | null) => {
        videoRef.current = video;
    }, []);

    const captureFaceInput = useCallback(() => {
        if (!enabled) {
            pendingInputRef.current = null;
            return;
        }
        const engine = engineRef.current;
        const video = videoRef.current;
        if (!engine) {
            pendingInputRef.current = Promise.resolve({
                outcome: 'engine_not_ready',
            });
            return;
        }
        if (!video) {
            pendingInputRef.current = Promise.resolve({ outcome: 'no_video' });
            return;
        }
        const shown = shownRef.current;
        const startedAt = Date.now();
        pendingInputRef.current = engine
            .analyze(video)
            .then((reading) =>
                toCaptureResult(reading, shown, Date.now() - startedAt),
            )
            .catch((error: unknown): FaceCaptureResult => {
                console.warn('Pengambilan wajah gagal:', error);
                return { outcome: 'error' };
            });
    }, [enabled]);

    const consumeFaceInput =
        useCallback(async (): Promise<FaceCaptureResult> => {
            const pending = pendingInputRef.current;
            if (!pending) return NOT_REQUESTED;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const timeout = new Promise<FaceCaptureResult>((resolve) => {
                timer = setTimeout(
                    () => resolve(TIMED_OUT),
                    FACE_INPUT_WAIT_MS,
                );
            });
            try {
                return await Promise.race([pending, timeout]);
            } catch (error) {
                console.warn('Pengambilan wajah gagal:', error);
                return { outcome: 'error' };
            } finally {
                clearTimeout(timer);
            }
        }, []);

    const clearFaceInput = useCallback(() => {
        pendingInputRef.current = null;
    }, []);

    return {
        suggestions,
        attachVideo,
        captureFaceInput,
        consumeFaceInput,
        clearFaceInput,
    };
}
