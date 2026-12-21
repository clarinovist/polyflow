'use client';

import { useForm, type Control, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { createAssetSchema, AssetFormValues } from '@/lib/schemas/finance';
import {
    MAX_ASSET_QUANTITY,
    expandAssetCodes,
    filterAccumulatedDepreciationAccounts,
    filterAssetAccounts,
    filterDepreciationExpenseAccounts,
    suggestPairedAccounts,
} from '@/lib/finance/fixed-asset-form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    Form,
    FormControl,
    FormDescription,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from '@/components/ui/form';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@/components/ui/dialog';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { createAsset, updateAsset } from '@/actions/finance/asset-actions';
import { Account, FixedAsset } from '@prisma/client';
import { AlertTriangle, Plus } from 'lucide-react';
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { cn, formatRupiah } from '@/lib/utils/utils';
import { format } from 'date-fns';
import { CalendarIcon } from 'lucide-react';

const SAVE_FAILED_MESSAGE = 'Gagal menyimpan aset. Silakan coba lagi.';

// Decimal columns may arrive already serialized to numbers (e.g. from getAssets).
type ExistingAsset = Omit<FixedAsset, 'purchaseValue' | 'scrapValue'> & {
    purchaseValue: FixedAsset['purchaseValue'] | number;
    scrapValue: FixedAsset['scrapValue'] | number;
};

export interface LocationOption {
    id: string;
    name: string;
}

interface AssetFormProps {
    existingAsset?: ExistingAsset;
    accounts: Account[];
    locations?: LocationOption[];
    /** Kode aset berikutnya; mengisi Kode Aset saat membuat aset baru. */
    suggestedAssetCode?: string;
    onSuccess?: () => void;
}

// create-only field (one card per unit); update never receives it.
type AssetFormInput = AssetFormValues & { quantity: number };

// Radix Select forbids an empty item value, so "Tanpa lokasi" uses a sentinel.
const NO_LOCATION_VALUE = '__none__';

function buildDefaults(
    existingAsset: ExistingAsset | undefined,
    suggestedAssetCode: string | undefined,
): AssetFormInput {
    return {
        name: existingAsset?.name || '',
        assetCode: existingAsset?.assetCode || suggestedAssetCode || '',
        category: existingAsset?.category || '',
        purchaseDate: existingAsset?.purchaseDate
            ? new Date(existingAsset.purchaseDate)
            : new Date(),
        purchaseValue: existingAsset?.purchaseValue
            ? Number(existingAsset.purchaseValue)
            : 0,
        scrapValue: existingAsset?.scrapValue
            ? Number(existingAsset.scrapValue)
            : 0,
        usefulLifeMonths: existingAsset?.usefulLifeMonths || 12,
        depreciationMethod:
            existingAsset?.depreciationMethod || 'STRAIGHT_LINE',
        status: existingAsset?.status || 'ACTIVE',
        assetAccountId: existingAsset?.assetAccountId || '',
        depreciationAccountId: existingAsset?.depreciationAccountId || '',
        accumulatedDepreciationAccountId:
            existingAsset?.accumulatedDepreciationAccountId || '',
        locationId: existingAsset?.locationId || '',
        quantity: 1,
    };
}

function readCount(data: unknown): number {
    if (data && typeof data === 'object' && 'count' in data) {
        const { count } = data as { count: unknown };
        if (typeof count === 'number') return count;
    }
    return 1;
}

function successMessage(isEdit: boolean, data: unknown): string {
    if (isEdit) return 'Aset berhasil diperbarui.';
    const count = readCount(data);
    return count > 1
        ? `${count} aset berhasil dibuat.`
        : 'Aset berhasil dibuat.';
}

function isValidQuantity(quantity: number): boolean {
    return (
        Number.isInteger(quantity) &&
        quantity >= 1 &&
        quantity <= MAX_ASSET_QUANTITY
    );
}

interface AccountSelectFieldProps {
    control: Control<AssetFormInput>;
    name:
        | 'assetAccountId'
        | 'depreciationAccountId'
        | 'accumulatedDepreciationAccountId';
    label: string;
    placeholder: string;
    options: Account[];
    onPick?: (accountId: string) => void;
}

function AccountSelectField({
    control,
    name,
    label,
    placeholder,
    options,
    onPick,
}: AccountSelectFieldProps) {
    return (
        <FormField
            control={control}
            name={name}
            render={({ field }) => (
                <FormItem>
                    <FormLabel>{label}</FormLabel>
                    <Select
                        onValueChange={(value) => {
                            field.onChange(value);
                            onPick?.(value);
                        }}
                        value={field.value}
                    >
                        <FormControl>
                            <SelectTrigger>
                                <SelectValue placeholder={placeholder} />
                            </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                            {options.map((acc) => (
                                <SelectItem key={acc.id} value={acc.id}>
                                    {acc.code} - {acc.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <FormMessage />
                </FormItem>
            )}
        />
    );
}

const MANUAL_ENTRY_NOTICE_TITLE = 'Input manual tidak membuat jurnal pembelian';
const MANUAL_ENTRY_NOTICE_BODY =
    'Form ini hanya mencatat kartu aset (untuk aset lama atau saldo awal); penyusutan tetap berjalan. Untuk pembelian baru dari supplier, gunakan PO → Penerimaan Barang: kartu aset dan jurnalnya terbentuk otomatis. Jangan input di dua jalur supaya aset tidak dobel.';

function ManualEntryNotice() {
    return (
        <div className="flex gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <div>
                <p className="font-medium">{MANUAL_ENTRY_NOTICE_TITLE}</p>
                <p className="text-amber-700/80 dark:text-amber-200/70">
                    {MANUAL_ENTRY_NOTICE_BODY}
                </p>
            </div>
        </div>
    );
}

export function AssetForm({
    existingAsset,
    accounts,
    locations = [],
    suggestedAssetCode,
    onSuccess,
}: AssetFormProps) {
    const [open, setOpen] = useState(false);
    const isEdit = Boolean(existingAsset);

    const form = useForm<AssetFormInput>({
        // Edit hides the unit count; its default of 1 passes and is dropped on save.
        resolver: zodResolver(createAssetSchema) as Resolver<AssetFormInput>,
        defaultValues: buildDefaults(existingAsset, suggestedAssetCode),
    });

    const assetAccountId = form.watch('assetAccountId');
    const depreciationAccountId = form.watch('depreciationAccountId');
    const accumulatedAccountId = form.watch('accumulatedDepreciationAccountId');
    const assetAccounts = useMemo(
        () => filterAssetAccounts(accounts, assetAccountId || undefined),
        [accounts, assetAccountId],
    );
    const expenseAccounts = useMemo(
        () =>
            filterDepreciationExpenseAccounts(
                accounts,
                depreciationAccountId || undefined,
            ),
        [accounts, depreciationAccountId],
    );
    const accumulatedAccounts = useMemo(
        () =>
            filterAccumulatedDepreciationAccounts(
                accounts,
                accumulatedAccountId || undefined,
            ),
        [accounts, accumulatedAccountId],
    );

    const assetCode = form.watch('assetCode');
    const quantity = Number(form.watch('quantity'));
    const purchaseValue = Number(form.watch('purchaseValue')) || 0;
    const showBatchSummary =
        !isEdit && isValidQuantity(quantity) && quantity > 1;
    const batchCodes = showBatchSummary
        ? expandAssetCodes(assetCode ?? '', quantity)
        : [];

    // Picking the asset account fills the other two when each has exactly one
    // matching account and the field is still empty.
    const fillPairedAccounts = (pickedId: string) => {
        const picked = accounts.find((a) => a.id === pickedId);
        if (!picked) return;
        const paired = suggestPairedAccounts(picked, accounts);
        const {
            accumulatedDepreciationAccountId,
            depreciationAccountId: expenseId,
        } = paired;
        if (
            accumulatedDepreciationAccountId &&
            !form.getValues('accumulatedDepreciationAccountId')
        ) {
            form.setValue(
                'accumulatedDepreciationAccountId',
                accumulatedDepreciationAccountId,
            );
        }
        if (expenseId && !form.getValues('depreciationAccountId')) {
            form.setValue('depreciationAccountId', expenseId);
        }
    };

    // Start every opening from fresh values so the suggested code follows the
    // latest asset list and abandoned edits are not carried over.
    const handleOpenChange = (nextOpen: boolean) => {
        if (nextOpen) {
            form.reset(buildDefaults(existingAsset, suggestedAssetCode));
        }
        setOpen(nextOpen);
    };

    const onSubmit = async (data: AssetFormInput) => {
        try {
            const { quantity: unitCount, ...values } = data;
            // Server actions return { success: false, error } instead of throwing,
            // so the result must be checked before reporting success.
            const result = existingAsset
                ? await updateAsset(existingAsset.id, values)
                : await createAsset({ ...values, quantity: unitCount });
            if (!result.success) {
                toast.error(result.error || SAVE_FAILED_MESSAGE);
                return;
            }
            toast.success(successMessage(isEdit, result.data));
            setOpen(false);
            onSuccess?.();
        } catch (error) {
            toast.error(SAVE_FAILED_MESSAGE);
            console.error(error);
        }
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>
                <Button variant={existingAsset ? 'ghost' : 'default'}>
                    {existingAsset ? (
                        'Ubah'
                    ) : (
                        <>
                            <Plus className="mr-2 h-4 w-4" /> Tambah Aset
                        </>
                    )}
                </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>
                        {existingAsset ? 'Ubah Aset' : 'Aset Tetap Baru'}
                    </DialogTitle>
                </DialogHeader>
                <Form {...form}>
                    <form
                        onSubmit={form.handleSubmit(onSubmit)}
                        className="space-y-4"
                    >
                        {!isEdit && <ManualEntryNotice />}
                        <div className="grid grid-cols-2 gap-4">
                            <FormField
                                control={form.control}
                                name="assetCode"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Kode Aset</FormLabel>
                                        <FormControl>
                                            <Input
                                                placeholder="FA-0001"
                                                {...field}
                                            />
                                        </FormControl>
                                        {!isEdit && (
                                            <FormDescription>
                                                Terisi saran dari kode terakhir;
                                                boleh diubah.
                                            </FormDescription>
                                        )}
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={form.control}
                                name="name"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Nama Aset</FormLabel>
                                        <FormControl>
                                            <Input
                                                placeholder="Mesin Extruder 1"
                                                {...field}
                                            />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <FormField
                                control={form.control}
                                name="category"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Kategori</FormLabel>
                                        <FormControl>
                                            <Input
                                                placeholder="Mesin, Bangunan, Kendaraan, dll."
                                                {...field}
                                            />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={form.control}
                                name="locationId"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Lokasi</FormLabel>
                                        <Select
                                            onValueChange={(value) =>
                                                field.onChange(
                                                    value === NO_LOCATION_VALUE
                                                        ? ''
                                                        : value,
                                                )
                                            }
                                            value={
                                                field.value || NO_LOCATION_VALUE
                                            }
                                        >
                                            <FormControl>
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Tanpa lokasi" />
                                                </SelectTrigger>
                                            </FormControl>
                                            <SelectContent>
                                                <SelectItem
                                                    value={NO_LOCATION_VALUE}
                                                >
                                                    Tanpa lokasi
                                                </SelectItem>
                                                {locations.map((location) => (
                                                    <SelectItem
                                                        key={location.id}
                                                        value={location.id}
                                                    >
                                                        {location.name}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <FormField
                                control={form.control}
                                name="purchaseDate"
                                render={({ field }) => (
                                    <FormItem className="flex flex-col">
                                        <FormLabel>Tanggal Perolehan</FormLabel>
                                        <Popover>
                                            <PopoverTrigger asChild>
                                                <FormControl>
                                                    <Button
                                                        variant={'outline'}
                                                        className={cn(
                                                            'w-full pl-3 text-left font-normal',
                                                            !field.value &&
                                                                'text-muted-foreground',
                                                        )}
                                                    >
                                                        {field.value ? (
                                                            format(
                                                                field.value,
                                                                'PPP',
                                                            )
                                                        ) : (
                                                            <span>
                                                                Pilih tanggal
                                                            </span>
                                                        )}
                                                        <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
                                                    </Button>
                                                </FormControl>
                                            </PopoverTrigger>
                                            <PopoverContent
                                                className="w-auto p-0"
                                                align="start"
                                            >
                                                <Calendar
                                                    mode="single"
                                                    selected={field.value}
                                                    onSelect={field.onChange}
                                                    disabled={(date) =>
                                                        date > new Date() ||
                                                        date <
                                                            new Date(
                                                                '1900-01-01',
                                                            )
                                                    }
                                                    initialFocus
                                                />
                                            </PopoverContent>
                                        </Popover>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            {!isEdit && (
                                <FormField
                                    control={form.control}
                                    name="quantity"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Jumlah Unit</FormLabel>
                                            <FormControl>
                                                <Input
                                                    type="number"
                                                    min={1}
                                                    max={MAX_ASSET_QUANTITY}
                                                    step={1}
                                                    {...field}
                                                />
                                            </FormControl>
                                            <FormDescription>
                                                Satu kartu aset per unit (maks.{' '}
                                                {MAX_ASSET_QUANTITY}).
                                            </FormDescription>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                            )}
                        </div>

                        {showBatchSummary && (
                            <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                                Akan dibuat {quantity} aset:{' '}
                                <span className="font-medium text-foreground">
                                    {batchCodes[0]} s/d{' '}
                                    {batchCodes[batchCodes.length - 1]}
                                </span>
                                . Total nilai perolehan{' '}
                                <span className="font-medium text-foreground">
                                    {formatRupiah(purchaseValue * quantity)}
                                </span>{' '}
                                ({quantity} x {formatRupiah(purchaseValue)}).
                            </p>
                        )}

                        <div className="grid grid-cols-3 gap-4">
                            <FormField
                                control={form.control}
                                name="purchaseValue"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>
                                            {isEdit
                                                ? 'Nilai Perolehan'
                                                : 'Nilai Perolehan per unit'}
                                        </FormLabel>
                                        <FormControl>
                                            <Input type="number" {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={form.control}
                                name="scrapValue"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Nilai Sisa</FormLabel>
                                        <FormControl>
                                            <Input type="number" {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={form.control}
                                name="usefulLifeMonths"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>
                                            Umur Manfaat (bulan)
                                        </FormLabel>
                                        <FormControl>
                                            <Input type="number" {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>

                        <div className="border-t pt-4">
                            <h3 className="mb-4 text-sm font-medium text-muted-foreground">
                                Akun GL
                            </h3>
                            <div className="grid grid-cols-1 gap-4">
                                <AccountSelectField
                                    control={form.control}
                                    name="assetAccountId"
                                    label="Akun Aset"
                                    placeholder="Pilih akun aset"
                                    options={assetAccounts}
                                    onPick={fillPairedAccounts}
                                />
                                <AccountSelectField
                                    control={form.control}
                                    name="depreciationAccountId"
                                    label="Akun Biaya Penyusutan"
                                    placeholder="Pilih akun biaya penyusutan"
                                    options={expenseAccounts}
                                />
                                <AccountSelectField
                                    control={form.control}
                                    name="accumulatedDepreciationAccountId"
                                    label="Akun Akumulasi Penyusutan"
                                    placeholder="Pilih akun akumulasi penyusutan"
                                    options={accumulatedAccounts}
                                />
                            </div>
                        </div>

                        <div className="flex justify-end gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setOpen(false)}
                            >
                                Batal
                            </Button>
                            <Button
                                type="submit"
                                disabled={form.formState.isSubmitting}
                            >
                                Simpan
                            </Button>
                        </div>
                    </form>
                </Form>
            </DialogContent>
        </Dialog>
    );
}
