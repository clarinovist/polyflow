'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { suggestKioskFaces } from '@/actions/admin/kiosk-face';
import type { KioskFaceInput } from '@/lib/face/face-input';
import type { FaceSuggestion } from '@/lib/face/matcher';
import type { FaceEngine } from '@/lib/face/browser/face-engine';

/** Frame dianalisis kira-kira sekali per detik. */
export const FACE_ANALYZE_INTERVAL_MS = 1000;
/** Kandidat dihapus setelah sekian frame berturut-turut tanpa wajah. */
export const FACE_SUGGESTION_CLEAR_AFTER_MISSES = 3;
/**
 * Batas menunggu hasil wajah saat Masuk. Lewat batas = absen jalan tanpa data
 * wajah; absen tidak boleh tertahan oleh inferensi yang lambat atau macet.
 */
export const FACE_INPUT_WAIT_MS = 2000;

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
    /** Hasil captureFaceInput; undefined bila tidak ada tepat satu wajah. */
    consumeFaceInput: () => Promise<KioskFaceInput | undefined>;
    clearFaceInput: () => void;
}

interface ShownSuggestion {
    employeeId: string;
    score: number;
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
    const pendingInputRef = useRef<Promise<KioskFaceInput | undefined> | null>(
        null,
    );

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
                console.warn('Saran wajah dinonaktifkan:', error);
            });
        return () => {
            isCancelled = true;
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
        const engine = engineRef.current;
        const video = videoRef.current;
        if (!enabled || !engine || !video) {
            pendingInputRef.current = null;
            return;
        }
        const shown = shownRef.current;
        pendingInputRef.current = engine.analyze(video).then((reading) => {
            // Daftar hanya bila tepat satu wajah, supaya wajah orang lain
            // di belakang tidak tersimpan atas nama karyawan ini.
            if (!reading || reading.faceCount !== 1) return undefined;
            return {
                embedding: reading.embedding,
                quality: reading.quality,
                suggestedEmployeeId: shown?.employeeId ?? null,
                suggestedScore: shown?.score ?? null,
            };
        });
    }, [enabled]);

    const consumeFaceInput = useCallback(async () => {
        const pending = pendingInputRef.current;
        if (!pending) return undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<undefined>((resolve) => {
            timer = setTimeout(() => resolve(undefined), FACE_INPUT_WAIT_MS);
        });
        try {
            return await Promise.race([pending, timeout]);
        } catch (error) {
            console.warn('Pengambilan wajah gagal:', error);
            return undefined;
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
