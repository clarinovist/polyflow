'use client';

import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { HrdFacePhoto } from '@/lib/face/enrollment-types';

interface Props {
    employeeName: string;
    photos: readonly HrdFacePhoto[];
    isDisabled: boolean;
    onDelete: (photoId: string) => void;
}

export function FacePhotoThumbs({
    employeeName,
    photos,
    isDisabled,
    onDelete,
}: Props) {
    if (photos.length === 0) return null;
    return (
        <ul className="flex flex-wrap gap-2">
            {photos.map((photo, index) => (
                <li key={photo.id} className="flex flex-col items-center gap-1">
                    {/* Gambar butuh sesi; next/image tidak meneruskannya. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                        src={photo.url}
                        alt={`Foto wajah ${index + 1} ${employeeName}`}
                        className="h-16 w-16 rounded-md border border-border object-cover"
                    />
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isDisabled}
                        onClick={() => onDelete(photo.id)}
                        aria-label={`Hapus foto ${index + 1} ${employeeName}`}
                    >
                        <Trash2 className="h-4 w-4" />
                        Hapus
                    </Button>
                </li>
            ))}
        </ul>
    );
}
