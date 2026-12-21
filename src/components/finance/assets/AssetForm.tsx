'use client';

import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { assetSchema, AssetFormValues } from '@/lib/schemas/finance';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    Form,
    FormControl,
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
import { useState } from 'react';
import { toast } from 'sonner';
import { createAsset, updateAsset } from '@/actions/finance/asset-actions';
import { Account, FixedAsset } from '@prisma/client';
import { Plus } from 'lucide-react';
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { cn } from '@/lib/utils/utils';
import { format } from 'date-fns';
import { CalendarIcon } from 'lucide-react';

const SAVE_FAILED_MESSAGE = 'Gagal menyimpan aset. Silakan coba lagi.';

// Decimal columns may arrive already serialized to numbers (e.g. from getAssets).
type ExistingAsset = Omit<FixedAsset, 'purchaseValue' | 'scrapValue'> & {
    purchaseValue: FixedAsset['purchaseValue'] | number;
    scrapValue: FixedAsset['scrapValue'] | number;
};

interface AssetFormProps {
    existingAsset?: ExistingAsset;
    accounts: Account[];
    onSuccess?: () => void;
}

export function AssetForm({
    existingAsset,
    accounts,
    onSuccess,
}: AssetFormProps) {
    const [open, setOpen] = useState(false);

    // Filter accounts by type if possible, or just pass all
    // In a real app, you'd filter: Asset Accounts, Expense Accounts (Depreciation), Accum Depr Accounts

    const form = useForm<AssetFormValues>({
        resolver: zodResolver(assetSchema) as Resolver<AssetFormValues>,
        defaultValues: {
            name: existingAsset?.name || '',
            assetCode: existingAsset?.assetCode || '',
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
        },
    });

    const onSubmit = async (data: AssetFormValues) => {
        try {
            // Server actions return { success: false, error } instead of throwing,
            // so the result must be checked before reporting success.
            const result = existingAsset
                ? await updateAsset(existingAsset.id, data)
                : await createAsset(data);
            if (!result.success) {
                toast.error(result.error || SAVE_FAILED_MESSAGE);
                return;
            }
            toast.success(
                existingAsset
                    ? 'Aset berhasil diperbarui.'
                    : 'Aset berhasil dibuat.',
            );
            setOpen(false);
            form.reset();
            onSuccess?.();
        } catch (error) {
            toast.error(SAVE_FAILED_MESSAGE);
            console.error(error);
        }
    };

    return (
        <Dialog open={open} onOpenChange={setOpen}>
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
                        <div className="grid grid-cols-2 gap-4">
                            <FormField
                                control={form.control}
                                name="assetCode"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Kode Aset</FormLabel>
                                        <FormControl>
                                            <Input
                                                placeholder="AST-001"
                                                {...field}
                                            />
                                        </FormControl>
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
                        </div>

                        <div className="grid grid-cols-3 gap-4">
                            <FormField
                                control={form.control}
                                name="purchaseValue"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Nilai Perolehan</FormLabel>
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
                                <FormField
                                    control={form.control}
                                    name="assetAccountId"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Akun Aset</FormLabel>
                                            <Select
                                                onValueChange={field.onChange}
                                                defaultValue={field.value}
                                            >
                                                <FormControl>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Pilih akun aset" />
                                                    </SelectTrigger>
                                                </FormControl>
                                                <SelectContent>
                                                    {accounts.map((acc) => (
                                                        <SelectItem
                                                            key={acc.id}
                                                            value={acc.id}
                                                        >
                                                            {acc.code} -{' '}
                                                            {acc.name}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="depreciationAccountId"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>
                                                Akun Biaya Penyusutan
                                            </FormLabel>
                                            <Select
                                                onValueChange={field.onChange}
                                                defaultValue={field.value}
                                            >
                                                <FormControl>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Pilih akun biaya penyusutan" />
                                                    </SelectTrigger>
                                                </FormControl>
                                                <SelectContent>
                                                    {accounts.map((acc) => (
                                                        <SelectItem
                                                            key={acc.id}
                                                            value={acc.id}
                                                        >
                                                            {acc.code} -{' '}
                                                            {acc.name}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="accumulatedDepreciationAccountId"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>
                                                Akun Akumulasi Penyusutan
                                            </FormLabel>
                                            <Select
                                                onValueChange={field.onChange}
                                                defaultValue={field.value}
                                            >
                                                <FormControl>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Pilih akun akumulasi penyusutan" />
                                                    </SelectTrigger>
                                                </FormControl>
                                                <SelectContent>
                                                    {accounts.map((acc) => (
                                                        <SelectItem
                                                            key={acc.id}
                                                            value={acc.id}
                                                        >
                                                            {acc.code} -{' '}
                                                            {acc.name}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                            <FormMessage />
                                        </FormItem>
                                    )}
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
