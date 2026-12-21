'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import {
    FILTER_ALL,
    FILTER_NO_LOCATION,
    type FixedAssetFilterOptions,
    type FixedAssetReportFilters,
} from '@/services/finance/fixed-asset-report-builder';

interface FixedAssetFiltersProps {
    filters: FixedAssetReportFilters;
    options: FixedAssetFilterOptions;
    onChange: (next: FixedAssetReportFilters) => void;
}

export function FixedAssetFilters({
    filters,
    options,
    onChange,
}: FixedAssetFiltersProps) {
    const update = (patch: Partial<FixedAssetReportFilters>) =>
        onChange({ ...filters, ...patch });

    return (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
            <div className="space-y-1">
                <Label htmlFor="fa-as-of">Tanggal posisi</Label>
                <Input
                    id="fa-as-of"
                    type="date"
                    value={filters.asOf}
                    onChange={(event) => {
                        if (event.target.value)
                            update({ asOf: event.target.value });
                    }}
                />
            </div>
            <div className="space-y-1">
                <Label htmlFor="fa-status">Status</Label>
                <NativeSelect
                    id="fa-status"
                    value={filters.status}
                    onChange={(event) =>
                        update({
                            status:
                                event.target.value === 'ACTIVE'
                                    ? 'ACTIVE'
                                    : 'ALL',
                        })
                    }
                >
                    <option value="ALL">Semua status</option>
                    <option value="ACTIVE">Aktif saja</option>
                </NativeSelect>
            </div>
            <div className="space-y-1">
                <Label htmlFor="fa-location">Lokasi</Label>
                <NativeSelect
                    id="fa-location"
                    value={filters.locationId}
                    onChange={(event) =>
                        update({ locationId: event.target.value })
                    }
                >
                    <option value={FILTER_ALL}>Semua lokasi</option>
                    <option value={FILTER_NO_LOCATION}>Tanpa lokasi</option>
                    {options.locations.map((location) => (
                        <option key={location.id} value={location.id}>
                            {location.name}
                        </option>
                    ))}
                </NativeSelect>
            </div>
            <div className="space-y-1">
                <Label htmlFor="fa-account">Akun aset</Label>
                <NativeSelect
                    id="fa-account"
                    value={filters.accountId}
                    onChange={(event) =>
                        update({ accountId: event.target.value })
                    }
                >
                    <option value={FILTER_ALL}>Semua akun aset</option>
                    {options.accounts.map((account) => (
                        <option key={account.id} value={account.id}>
                            {account.code} - {account.name}
                        </option>
                    ))}
                </NativeSelect>
            </div>
        </div>
    );
}
