'use client';

import { useState } from 'react';

/**
 * Nilai terakhir yang tidak null. Isi dialog tetap utuh selama animasi tutup,
 * saat permintaannya sudah dikosongkan.
 */
export function useLastPresent<T>(value: T | null): T | null {
    const [last, setLast] = useState(value);
    if (value !== null && value !== last) setLast(value);
    return value ?? last;
}
