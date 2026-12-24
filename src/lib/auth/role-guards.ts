import { AuthorizationError } from '@/lib/errors/errors';
import { hasAnyRole, type RoleBearer } from '@/lib/auth/roles';

/** Tambah/ubah/hapus karyawan dan peran pekerjaan. */
export const EMPLOYEE_EDITOR_ROLES = ['HRD', 'PRODUCTION'] as const;

/** Tambah/ubah/hapus shift kerja. */
export const SHIFT_EDITOR_ROLES = ['HRD', 'PRODUCTION', 'PLANNING'] as const;

/** Ubah stok, opname, dan lokasi. */
export const STOCK_OPERATOR_ROLES = [
    'WAREHOUSE',
    'PRODUCTION',
    'PLANNING',
] as const;

/** Kirim laporan harian produksi lewat API. */
export const PRODUCTION_REPORT_ROLES = ['PRODUCTION', 'PLANNING'] as const;

/** Lihat data pribadi karyawan (NIK, rekening, alamat, dll). */
export const EMPLOYEE_PERSONAL_DATA_ROLES = [
    'HRD',
    'FINANCE',
    'PRODUCTION',
] as const;

/** Menolak pengguna tanpa salah satu peran di `roles`; ADMIN selalu lolos. */
export function assertHasAnyRole(
    user: RoleBearer,
    roles: readonly string[],
    message: string,
): void {
    if (!hasAnyRole(user, [...roles])) {
        throw new AuthorizationError(message);
    }
}
