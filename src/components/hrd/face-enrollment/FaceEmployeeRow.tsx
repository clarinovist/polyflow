'use client';

import { useRef, type ChangeEvent } from 'react';
import { Upload } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE } from '@/lib/face/constants';
import type { FaceEnrollmentEmployee } from '@/lib/face/enrollment-types';
import { describeStatuses } from './faceEnrollmentView';
import { FacePhotoThumbs } from './FacePhotoThumbs';

const ACCEPTED_TYPES = 'image/jpeg,image/png,image/webp';

interface Props {
    employee: FaceEnrollmentEmployee;
    isBusy: boolean;
    onUpload: (employee: FaceEnrollmentEmployee, files: File[]) => void;
    onDelete: (employee: FaceEnrollmentEmployee, photoId: string) => void;
}

function UploadButton({ employee, isBusy, onUpload }: Omit<Props, 'onDelete'>) {
    const inputRef = useRef<HTMLInputElement>(null);
    const isFull =
        employee.hrdPhotos.length >= FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE;

    const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
        // Salin dulu: FileList ikut kosong saat value direset.
        const files = Array.from(event.target.files ?? []);
        event.target.value = '';
        if (files.length > 0) onUpload(employee, files);
    };

    return (
        <div className="space-y-1 sm:text-right">
            <input
                ref={inputRef}
                type="file"
                accept={ACCEPTED_TYPES}
                multiple
                className="hidden"
                aria-label={`Berkas foto ${employee.name}`}
                onChange={handleChange}
            />
            <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                disabled={isBusy || isFull}
                onClick={() => inputRef.current?.click()}
                aria-label={`Upload foto ${employee.name}`}
            >
                <Upload className="h-4 w-4" />
                Upload foto
            </Button>
            {isFull ? (
                <p className="text-xs text-muted-foreground">
                    Sudah {FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE} foto. Hapus salah
                    satu untuk mengganti.
                </p>
            ) : null}
        </div>
    );
}

export function FaceEmployeeRow({
    employee,
    isBusy,
    onUpload,
    onDelete,
}: Props) {
    return (
        <li className="space-y-3 py-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                    <p className="break-words font-medium">{employee.name}</p>
                    <p className="text-xs text-muted-foreground">
                        {employee.code}
                    </p>
                    <div className="flex flex-wrap gap-1">
                        {describeStatuses(employee).map((label) => (
                            <Badge key={label} variant="secondary">
                                {label}
                            </Badge>
                        ))}
                    </div>
                </div>
                <UploadButton
                    employee={employee}
                    isBusy={isBusy}
                    onUpload={onUpload}
                />
            </div>
            <FacePhotoThumbs
                employeeName={employee.name}
                photos={employee.hrdPhotos}
                isDisabled={isBusy}
                onDelete={(photoId) => onDelete(employee, photoId)}
            />
        </li>
    );
}
