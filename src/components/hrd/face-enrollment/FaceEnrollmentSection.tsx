'use client';

import { useState } from 'react';
import { UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE } from '@/lib/face/constants';
import type { FaceEnrollmentEmployee } from '@/lib/face/enrollment-types';
import { FaceConfirmDialog } from './FaceConfirmDialog';
import { FaceDeleteDialog, type DeleteTarget } from './FaceDeleteDialog';
import { FaceEmployeeDirectory } from './FaceEmployeeDirectory';
import { FaceUploadResults } from './FaceUploadResults';
import { useFaceEnrollmentActions } from './useFaceEnrollmentActions';
import { useFaceEnrollmentList } from './useFaceEnrollmentList';

interface Props {
    initialEmployees: FaceEnrollmentEmployee[] | null;
    initialError: string | null;
}

function EnrollmentHeader() {
    return (
        <CardHeader>
            <CardTitle className="flex items-center gap-2">
                <UserRound className="h-5 w-5" />
                Pendaftaran foto wajah
            </CardTitle>
            <CardDescription>
                Unggah 1-{FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE} foto per orang:
                wajah dekat, menghadap depan, sendirian, dan terang. Jangan
                memakai foto seluruh badan atau scan KTP. Foto wajah adalah data
                pribadi: beri tahu karyawan sebelum mengunggahnya.
            </CardDescription>
        </CardHeader>
    );
}

function LoadError({
    message,
    onRetry,
}: {
    message: string;
    onRetry: () => void;
}) {
    return (
        <div className="space-y-2 rounded-lg border border-destructive/30 p-3">
            <p className="text-sm text-destructive" role="alert">
                Gagal memuat daftar karyawan. {message}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={onRetry}>
                Coba lagi
            </Button>
        </div>
    );
}

export function FaceEnrollmentSection({
    initialEmployees,
    initialError,
}: Props) {
    const { employees, loadError, refresh } = useFaceEnrollmentList(
        initialEmployees,
        initialError,
    );
    const actions = useFaceEnrollmentActions(refresh);
    const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

    return (
        <Card>
            <EnrollmentHeader />
            <CardContent className="space-y-4">
                {loadError ? (
                    <LoadError message={loadError} onRetry={refresh} />
                ) : null}
                {employees ? (
                    <FaceEmployeeDirectory
                        employees={employees}
                        isBusy={actions.isBusy}
                        onUpload={actions.upload}
                        onDelete={({ name }, photoId) =>
                            setDeleteTarget({ employeeName: name, photoId })
                        }
                    />
                ) : null}
                <FaceUploadResults
                    progress={actions.progress}
                    results={actions.results}
                />
            </CardContent>
            <FaceConfirmDialog
                request={actions.request}
                onSettle={actions.settle}
            />
            <FaceDeleteDialog
                target={deleteTarget}
                onClose={() => setDeleteTarget(null)}
                onConfirm={(target) =>
                    actions.remove(target.employeeName, target.photoId)
                }
            />
        </Card>
    );
}
