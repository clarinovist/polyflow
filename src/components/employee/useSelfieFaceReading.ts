'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FaceEngine } from '@/lib/face/browser/face-engine';

/**
 * Batas menunggu hasil wajah saat Masuk. Lewat batas = absen jalan tanpa data
 * wajah; absen tidak boleh tertahan oleh inferensi yang lambat atau macet.
 */
export const SELFIE_FACE_WAIT_MS = 2000;

/** HTMLMediaElement.HAVE_CURRENT_DATA: sudah ada frame yang bisa digambar. */
const HAVE_CURRENT_DATA = 2;

/** Perangkat dengan RAM di bawah ini (GB) tidak memuat model wajah (~38 MB). */
export const SELFIE_FACE_MIN_DEVICE_MEMORY_GB = 2;

/** Bukti wajah yang dikirim ke server; server yang memutuskan cocok/tidaknya. */
export type SelfieFacePayload =
    | { embedding: number[]; quality: number }
    | { noFace: true };

export interface SelfieFaceReadingApi {
    /** Callback ref untuk elemen video kamera (LiveSelfieCapture.onVideoElement). */
    attachVideo: (video: HTMLVideoElement | null) => void;
    /** Analisis frame video yang sama saat selfie diambil. */
    captureFace: () => void;
    /**
     * Hasil captureFace. undefined = tidak ada hasil (model belum siap, gagal,
     * lewat batas waktu, atau dilewati): server menandai "tidak diperiksa".
     */
    consumeFace: () => Promise<SelfieFacePayload | undefined>;
    clearFace: () => void;
}

function isLowMemoryDevice(): boolean {
    if (typeof navigator === 'undefined') return false;
    const { deviceMemory } = navigator as Navigator & { deviceMemory?: number };
    return (
        typeof deviceMemory === 'number' &&
        deviceMemory < SELFIE_FACE_MIN_DEVICE_MEMORY_GB
    );
}

/**
 * Baca wajah dari selfie absen /my. Model dimuat malas lewat import dinamis,
 * hanya bila fitur menyala dan kamera selfie sudah aktif (bukan saat halaman
 * dibuka). Semua kegagalan ditelan: absen tidak pernah bergantung pada ini,
 * dan hasil tidak pernah ditampilkan ke karyawan.
 */
export function useSelfieFaceReading({
    enabled,
}: {
    enabled: boolean;
}): SelfieFaceReadingApi {
    const [hasVideo, setHasVideo] = useState(false);
    const engineRef = useRef<FaceEngine | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const pendingRef = useRef<Promise<SelfieFacePayload> | null>(null);

    useEffect(() => {
        if (!enabled || !hasVideo || isLowMemoryDevice()) return;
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
                console.warn('Cek wajah absen dinonaktifkan:', error);
            });
        return () => {
            isCancelled = true;
            engineRef.current = null;
            pendingRef.current = null;
            void loaded?.dispose();
        };
    }, [enabled, hasVideo]);

    const attachVideo = useCallback((video: HTMLVideoElement | null) => {
        videoRef.current = video;
        if (!video) return;
        // Elemen video sudah ada saat halaman dibuka, jauh sebelum izin kamera.
        // Model baru dimuat setelah kamera benar-benar menayangkan gambar.
        // Hanya naik: preview selfie melepas elemen video, model tetap dipakai.
        if (!video.paused && video.readyState >= HAVE_CURRENT_DATA) {
            setHasVideo(true);
            return;
        }
        video.addEventListener('playing', () => setHasVideo(true), {
            once: true,
        });
    }, []);

    const captureFace = useCallback(() => {
        const engine = engineRef.current;
        const video = videoRef.current;
        if (!enabled || !engine || !video) {
            pendingRef.current = null;
            return;
        }
        pendingRef.current = engine.analyze(video).then((reading) =>
            // Tepat satu wajah, supaya wajah orang lain di belakang tidak dibandingkan.
            reading && reading.faceCount === 1
                ? { embedding: reading.embedding, quality: reading.quality }
                : { noFace: true as const },
        );
    }, [enabled]);

    const consumeFace = useCallback(async () => {
        const pending = pendingRef.current;
        if (!pending) return undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<undefined>((resolve) => {
            timer = setTimeout(() => resolve(undefined), SELFIE_FACE_WAIT_MS);
        });
        try {
            return await Promise.race([pending, timeout]);
        } catch (error) {
            console.warn('Pembacaan wajah absen gagal:', error);
            return undefined;
        } finally {
            clearTimeout(timer);
        }
    }, []);

    const clearFace = useCallback(() => {
        pendingRef.current = null;
    }, []);

    return { attachVideo, captureFace, consumeFace, clearFace };
}
