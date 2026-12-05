import type { ReactNode } from 'react';
import { AttendanceLoadError } from '@/components/hrd/attendance/AttendanceLoadError';

interface Props<T> {
    data: T | null;
    error: string | null;
    isLoading: boolean;
    onRetry: () => void;
    loadingText: string;
    children: (data: T) => ReactNode;
}

/** Shared load states for a factory monitor card: error with retry, loading, then body. */
export function MonitorRequestContent<T>({
    data,
    error,
    isLoading,
    onRetry,
    loadingText,
    children,
}: Props<T>) {
    if (error) return <AttendanceLoadError message={error} onRetry={onRetry} />;
    if (!data || isLoading) {
        return (
            <p
                role="status"
                className="py-8 text-center text-sm text-muted-foreground"
            >
                {loadingText}
            </p>
        );
    }
    return <>{children(data)}</>;
}
