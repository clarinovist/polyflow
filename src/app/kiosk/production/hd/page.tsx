import { redirect } from 'next/navigation';
import { getKioskOperatorSession } from '@/lib/auth/kiosk-operator-session';
import { getProductionOrders } from '@/actions/production/production-orders';
import { getMachines } from '@/actions/production/machines';
import { ProductionStatus } from '@prisma/client';
import { serializeData } from '@/lib/utils/utils';
import { withTenantPage } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { logger } from '@/lib/config/logger';
import { readKioskFeatureSettings } from '@/services/settings/kiosk-feature-service';
import HdProductionForm from './HdProductionForm';
import Link from 'next/link';
import { kioskButton } from '@/components/kiosk/ui/kiosk-button';
import { ArrowLeft } from 'lucide-react';

export const metadata = {
    title: 'Mesin HD - Polyflow Kiosk',
};

const getData = withTenantPage(async function getData() {
    const hasProsesKhusus = await readKioskFeatureSettings();
    if (!hasProsesKhusus) {
        redirect('/kiosk');
    }

    const operator = await getKioskOperatorSession();
    if (!operator) redirect('/kiosk');

    const allOrders = await getProductionOrders();
    const orders = allOrders.filter((o) =>
        (
            [
                ProductionStatus.RELEASED,
                ProductionStatus.IN_PROGRESS,
            ] as ProductionStatus[]
        ).includes(o.status),
    );

    const machinesRes = await getMachines();
    const machines =
        machinesRes.success && machinesRes.data ? machinesRes.data : [];

    // Kiosk tanpa login pengguna: query langsung setelah PIN operator lolos,
    // hanya id dan nama.
    const employees = await prisma.employee
        .findMany({
            where: { status: 'ACTIVE' },
            select: { id: true, name: true },
            orderBy: { createdAt: 'desc' },
        })
        .catch((error: unknown) => {
            logger.error('Gagal mengambil daftar karyawan kiosk', {
                error,
                module: 'HdKioskPage',
            });
            return [];
        });

    return {
        // Public client props: never serialize whole employee, machine or product records.
        orders: serializeData(
            orders.map((order) => ({
                id: order.id,
                orderNumber: order.orderNumber,
                bom: {
                    productVariant: {
                        name: order.bom.productVariant.name,
                        primaryUnit: order.bom.productVariant.primaryUnit,
                        salesUnit: order.bom.productVariant.salesUnit,
                        conversionFactor:
                            order.bom.productVariant.conversionFactor,
                    },
                },
            })),
        ),
        operator: { id: operator.employeeId, name: operator.name },
        machines: machines.map(({ id, name }) => ({ id, name })),
        employees: employees.map(({ id, name }) => ({ id, name })),
    };
});

export default async function HdKioskPage() {
    const { orders, machines, employees, operator } = await getData();

    return (
        <div className="bg-background p-4 md:p-6 max-w-7xl mx-auto space-y-4">
            <Link href="/kiosk" className={kioskButton({ tone: 'ghost' })}>
                <ArrowLeft aria-hidden="true" /> Kembali ke hub
            </Link>
            <div className="bg-card border-2 rounded-2xl p-4 md:p-6">
                <h1 className="text-2xl md:text-3xl font-black uppercase tracking-tighter mb-6">
                    Laporan Harian Mesin HD
                </h1>
                <HdProductionForm
                    orders={orders}
                    machines={machines}
                    employees={employees}
                    operator={operator}
                />
            </div>
        </div>
    );
}
