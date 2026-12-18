'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { createWorkShift, updateWorkShift } from '@/actions/admin/work-shifts';
import { toast } from 'sonner';
import { WorkShift, WorkShiftStatus } from '@prisma/client';

const formSchema = z.object({
    name: z.string().min(1, 'Nama shift wajib diisi'),
    startTime: z
        .string()
        .regex(
            /^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/,
            'Format waktu harus HH:mm',
        ),
    endTime: z
        .string()
        .regex(
            /^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/,
            'Format waktu harus HH:mm',
        ),
    plannedHours: z
        .number()
        .min(0, 'Jam rencana minimal 0')
        .max(24, 'Jam rencana maksimal 24')
        .optional(),
    isActive: z.boolean(),
});

type FormValues = z.infer<typeof formSchema>;

interface ShiftDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    shiftToEdit?: WorkShift | null;
    onSuccess?: () => void;
}

export function ShiftDialog({
    open,
    onOpenChange,
    shiftToEdit,
    onSuccess,
}: ShiftDialogProps) {
    const [loading, setLoading] = useState(false);

    const form = useForm<FormValues>({
        resolver: zodResolver(formSchema),
        defaultValues: {
            name: '',
            startTime: '08:00',
            endTime: '16:00',
            plannedHours: undefined,
            isActive: true,
        },
        values: shiftToEdit
            ? {
                  name: shiftToEdit.name,
                  startTime: shiftToEdit.startTime,
                  endTime: shiftToEdit.endTime,
                  plannedHours:
                      shiftToEdit.plannedHours != null
                          ? Number(shiftToEdit.plannedHours)
                          : undefined,
                  isActive: shiftToEdit.status === 'ACTIVE',
              }
            : undefined,
    });

    // Reset form when dialog closes or opens in a new mode
    // Ideally we rely on key or useEffect, but react-hook-form 'values' prop handles updates when shiftToEdit changes/

    async function onSubmit(values: FormValues) {
        setLoading(true);
        try {
            const status = values.isActive
                ? WorkShiftStatus.ACTIVE
                : WorkShiftStatus.INACTIVE;
            let result;

            if (shiftToEdit) {
                result = await updateWorkShift(shiftToEdit.id, {
                    name: values.name,
                    startTime: values.startTime,
                    endTime: values.endTime,
                    status,
                    plannedHours: values.plannedHours ?? null,
                });
            } else {
                result = await createWorkShift({
                    name: values.name,
                    startTime: values.startTime,
                    endTime: values.endTime,
                    status,
                    plannedHours: values.plannedHours ?? null,
                });
            }

            if (result.success) {
                toast.success(
                    shiftToEdit
                        ? 'Shift berhasil diperbarui.'
                        : 'Shift berhasil dibuat.',
                );
                onOpenChange(false);
                form.reset();
                if (onSuccess) onSuccess();
            } else {
                toast.error(result.error || 'Gagal menyimpan shift');
            }
        } catch (error) {
            console.error(error);
            toast.error('Gagal menyimpan shift. Silakan coba lagi.');
        } finally {
            setLoading(false);
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-[425px]">
                <DialogHeader>
                    <DialogTitle>
                        {shiftToEdit ? 'Ubah Shift' : 'Tambah Shift Baru'}
                    </DialogTitle>
                    <DialogDescription>Atur nama, jam kerja, dan status shift.</DialogDescription>
                </DialogHeader>
                <Form {...form}>
                    <form
                        onSubmit={form.handleSubmit(onSubmit)}
                        className="space-y-4"
                    >
                        <FormField
                            control={form.control}
                            name="name"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Nama Shift</FormLabel>
                                    <FormControl>
                                        <Input
                                            placeholder="contoh: Shift Pagi"
                                            {...field}
                                        />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                        <div className="grid grid-cols-2 gap-4">
                            <FormField
                                control={form.control}
                                name="startTime"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Jam Mulai</FormLabel>
                                        <FormControl>
                                            <Input type="time" {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={form.control}
                                name="endTime"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Jam Selesai</FormLabel>
                                        <FormControl>
                                            <Input type="time" {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>
                        <FormField
                            control={form.control}
                            name="plannedHours"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>
                                        Jam Rencana (opsional)
                                    </FormLabel>
                                    <FormControl>
                                        <Input
                                            type="number"
                                            step="0.5"
                                            min="0"
                                            max="24"
                                            placeholder="otomatis dari jam mulai–selesai"
                                            value={field.value ?? ''}
                                            onChange={(e) => {
                                                const v = e.target.value;
                                                field.onChange(
                                                    v === ''
                                                        ? undefined
                                                        : parseFloat(v),
                                                );
                                            }}
                                        />
                                    </FormControl>
                                    <p className="text-xs text-muted-foreground">
                                        Kosongkan agar dihitung otomatis dari jam mulai sampai jam selesai
                                    </p>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                        <FormField
                            control={form.control}
                            name="isActive"
                            render={({ field }) => (
                                <FormItem className="flex flex-row items-center justify-between rounded-lg border p-4">
                                    <div className="space-y-0.5">
                                        <FormLabel className="text-base">
                                            {field.value ? 'Aktif' : 'Nonaktif'}
                                        </FormLabel>
                                    </div>
                                    <FormControl>
                                        <Switch
                                            checked={field.value}
                                            onCheckedChange={field.onChange}
                                        />
                                    </FormControl>
                                </FormItem>
                            )}
                        />
                        <DialogFooter>
                            <Button type="button" variant="outline" disabled={loading} onClick={() => onOpenChange(false)}>Batal</Button>
                            <Button type="submit" disabled={loading}>
                                {loading ? 'Menyimpan...' : 'Simpan Shift'}
                            </Button>
                        </DialogFooter>
                    </form>
                </Form>
            </DialogContent>
        </Dialog>
    );
}
