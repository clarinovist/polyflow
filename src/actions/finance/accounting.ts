'use server';

import { withTenant } from '@/lib/core/tenant';
import { AccountingService } from '@/services/accounting/accounting-service';
import {
    requireFinanceAccess,
    requireFinanceMutation,
    requireFinanceApprover,
} from '@/lib/auth/finance-access';
import { serializeData } from '@/lib/utils/utils';
import { revalidatePath } from 'next/cache';
import { AccountType, AccountCategory } from '@prisma/client';
import { safeAction, BusinessRuleError } from '@/lib/errors/errors';
import { recordPerformanceSample } from '@/lib/tools/performance-sample';
import {
    GENERAL_LEDGER_SUMMARY_ROUTE,
    BALANCE_SHEET_ROUTE,
    INCOME_STATEMENT_ROUTE,
    TRIAL_BALANCE_ROUTE,
} from '@/lib/constants/performance';
import { FixedAssetService } from '@/services/finance/fixed-asset-service';
import { BudgetService } from '@/services/finance/budget-service';
import {
    getInventoryAdjustmentReconciliation as getInventoryAdjustmentReconciliationService,
    getInventoryAdjustmentReportDetails as getInventoryAdjustmentReportDetailsService,
} from '@/services/accounting/inventory-adjustment-report-service';
import type { FinanceLedgerQueryInput } from '@/services/business-query/finance-ledger-query';

export const getChartOfAccounts = withTenant(
    async function getChartOfAccounts() {
        return safeAction(async () => {
            await requireFinanceAccess();
            const accounts = await AccountingService.getChartOfAccounts();
            return serializeData(accounts);
        });
    },
);

export const createAccount = withTenant(async function createAccount(data: {
    code: string;
    name: string;
    type: AccountType;
    category: AccountCategory;
    description?: string;
}) {
    return safeAction(async () => {
        await requireFinanceMutation();
        try {
            const account = await AccountingService.createAccount(data);
            revalidatePath('/finance/coa');
            return serializeData(account);
        } catch {
            throw new BusinessRuleError('Gagal memproses transaksi akuntansi');
        }
    });
});
export const deleteAccount = withTenant(async function deleteAccount(
    id: string,
) {
    return safeAction(async () => {
        await requireFinanceMutation();
        try {
            await AccountingService.deleteAccount(id);
            revalidatePath('/finance/coa');
        } catch {
            throw new BusinessRuleError('Gagal memproses transaksi akuntansi');
        }
    });
});
export const getAccountBalance = withTenant(async function getAccountBalance(
    accountId: string,
    startDate?: Date,
    endDate?: Date,
) {
    return safeAction(async () => {
        await requireFinanceAccess();
        const balance = await AccountingService.getAccountBalance(
            accountId,
            startDate,
            endDate,
        );
        return balance;
    });
});

export const getTrialBalance = withTenant(async function getTrialBalance(
    startDate?: Date,
    endDate?: Date,
) {
    return safeAction(async () => {
        await requireFinanceAccess();
        const startedAt = performance.now();
        const data = await AccountingService.getTrialBalance(
            startDate,
            endDate,
        );
        recordPerformanceSample(TRIAL_BALANCE_ROUTE, startedAt, 'finance');
        return serializeData(data);
    });
});

export const getIncomeStatement = withTenant(async function getIncomeStatement(
    startDate: Date,
    endDate: Date,
) {
    return safeAction(async () => {
        await requireFinanceAccess();
        // Ensure dates are dates (serialization might make them strings if passed from client directly differently)
        const start = new Date(startDate);
        const end = new Date(endDate);
        const startedAt = performance.now();
        const data = await AccountingService.getIncomeStatement(start, end);
        recordPerformanceSample(INCOME_STATEMENT_ROUTE, startedAt, 'finance');
        return serializeData(data);
    });
});

export const getInventoryAdjustmentReportDetails = withTenant(
    async function getInventoryAdjustmentReportDetails(
        accountId: string,
        startDate: Date,
        endDate: Date,
    ) {
        return safeAction(async () => {
            await requireFinanceAccess();
            const data = await getInventoryAdjustmentReportDetailsService(
                accountId,
                new Date(startDate),
                new Date(endDate),
            );
            return serializeData(data);
        });
    },
);

export const getInventoryAdjustmentReconciliation = withTenant(
    async function getInventoryAdjustmentReconciliation(
        startDate: Date,
        endDate: Date,
    ) {
        return safeAction(async () => {
            await requireFinanceAccess();
            const data = await getInventoryAdjustmentReconciliationService(
                new Date(startDate),
                new Date(endDate),
            );
            return serializeData(data);
        });
    },
);

export const getCashFlowStatement = withTenant(
    async function getCashFlowStatement(startDate: Date, endDate: Date) {
        return safeAction(async () => {
            await requireFinanceAccess();
            const start = new Date(startDate);
            const end = new Date(endDate);
            const data = await AccountingService.getCashFlowStatement(
                start,
                end,
            );
            return serializeData(data);
        });
    },
);

export const getBalanceSheet = withTenant(async function getBalanceSheet(
    asOfDate: Date,
) {
    return safeAction(async () => {
        await requireFinanceAccess();
        const date = new Date(asOfDate);
        const startedAt = performance.now();
        const data = await AccountingService.getBalanceSheet(date);
        recordPerformanceSample(BALANCE_SHEET_ROUTE, startedAt, 'finance');
        return serializeData(data);
    });
});

export const getGeneralLedger = withTenant(async function getGeneralLedger(
    startDate?: Date,
    endDate?: Date,
) {
    return safeAction(async () => {
        await requireFinanceAccess();
        const data = await AccountingService.getGeneralLedger(
            startDate ? new Date(startDate) : undefined,
            endDate ? new Date(endDate) : undefined,
        );
        return serializeData(data);
    });
});

export const getGeneralLedgerSummary = withTenant(
    async function getGeneralLedgerSummary(startDate?: Date, endDate?: Date) {
        return safeAction(async () => {
            await requireFinanceAccess();
            const startedAt = performance.now();
            const data = await AccountingService.getGeneralLedgerSummary(
                startDate ? new Date(startDate) : undefined,
                endDate ? new Date(endDate) : undefined,
            );
            recordPerformanceSample(
                GENERAL_LEDGER_SUMMARY_ROUTE,
                startedAt,
                'finance',
            );
            return serializeData(data);
        });
    },
);

export const getGeneralLedgerAccountEntries = withTenant(
    async function getGeneralLedgerAccountEntries(
        accountId: string,
        startDate?: Date,
        endDate?: Date,
    ) {
        return safeAction(async () => {
            await requireFinanceAccess();
            const data = await AccountingService.getGeneralLedgerAccountEntries(
                accountId,
                startDate ? new Date(startDate) : undefined,
                endDate ? new Date(endDate) : undefined,
            );
            return serializeData(data);
        });
    },
);

export const queryGeneralLedger = withTenant(async function queryGeneralLedger(
    input: FinanceLedgerQueryInput,
) {
    return safeAction(async () => {
        await requireFinanceAccess();
        const data = await AccountingService.queryFinanceLedger(input);
        return serializeData(data);
    });
});

export const getFiscalPeriods = withTenant(async function getFiscalPeriods() {
    return safeAction(async () => {
        await requireFinanceAccess();
        const periods = await AccountingService.getFiscalPeriods();
        return serializeData(periods);
    });
});

export const createFiscalPeriod = withTenant(async function createFiscalPeriod(
    year: number,
    month: number,
) {
    return safeAction(async () => {
        await requireFinanceMutation();
        try {
            const period = await AccountingService.createFiscalPeriod(
                year,
                month,
            );
            revalidatePath('/finance/periods');
            return serializeData(period);
        } catch {
            throw new BusinessRuleError('Gagal memproses transaksi akuntansi');
        }
    });
});

export const closeFiscalPeriod = withTenant(async function closeFiscalPeriod(
    id: string,
) {
    return safeAction(async () => {
        const session = await requireFinanceApprover();
        try {
            const period = await AccountingService.closeFiscalPeriod(
                id,
                session.user.id,
            );
            revalidatePath('/finance/periods');
            revalidatePath('/finance/journals');
            return serializeData(period);
        } catch {
            throw new BusinessRuleError('Gagal memproses transaksi akuntansi');
        }
    });
});

export const createYearEndClosingEntry = withTenant(
    async function createYearEndClosingEntry(year: number) {
        return safeAction(async () => {
            const session = await requireFinanceApprover();
            try {
                await AccountingService.createYearEndClosingEntry(
                    year,
                    session.user.id,
                );
                revalidatePath('/finance/journals');
                revalidatePath('/finance/coa');
            } catch {
                throw new BusinessRuleError(
                    'Gagal memproses transaksi akuntansi',
                );
            }
        });
    },
);

export const getFixedAssets = withTenant(async function getFixedAssets() {
    return safeAction(async () => {
        await requireFinanceAccess();
        const assets = await FixedAssetService.getAssets();
        return serializeData(assets);
    });
});
export const runDepreciation = withTenant(async function runDepreciation(
    year: number,
    month: number,
) {
    return safeAction(async () => {
        const session = await requireFinanceMutation();
        try {
            const results = await FixedAssetService.runDepreciation(
                year,
                month,
                session.user.id,
            );
            revalidatePath('/finance/assets');
            revalidatePath('/finance/journals');
            return { count: results.length };
        } catch {
            throw new BusinessRuleError('Gagal memproses transaksi akuntansi');
        }
    });
});

export const getBudgets = withTenant(async function getBudgets(
    year: number,
    month: number,
) {
    return safeAction(async () => {
        await requireFinanceAccess();
        const data = await BudgetService.getBudgets(year, month);
        return serializeData(data);
    });
});

export const setBudget = withTenant(async function setBudget(data: {
    accountId: string;
    year: number;
    month: number;
    amount: number;
}) {
    return safeAction(async () => {
        await requireFinanceMutation();
        try {
            const budget = await BudgetService.setBudget(data);
            revalidatePath('/finance/budgeting/input');
            return serializeData(budget);
        } catch {
            throw new BusinessRuleError('Gagal memproses transaksi akuntansi');
        }
    });
});

export const getBudgetVariance = withTenant(async function getBudgetVariance(
    year: number,
    month: number,
) {
    return safeAction(async () => {
        await requireFinanceAccess();
        const data = await BudgetService.getVarianceReport(year, month);
        return serializeData(data);
    });
});

export const getAccountingDashboardData = withTenant(
    async function getAccountingDashboardData() {
        return safeAction(async () => {
            await requireFinanceAccess();

            // 1. Get today, start of month, etc.
            const now = new Date();
            const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

            // 2. Fetch MTD Performance
            const performance = await AccountingService.getIncomeStatement(
                startOfMonth,
                now,
            );

            // 3. Fetch specific critical account group balances
            // Cash/Bank (Current Assets with isCashAccount=true often, or mapping)
            // For now, let's just use service methods
            const coa = await AccountingService.getChartOfAccounts();

            const cashAccounts = coa.filter(
                (a: { isCashAccount: boolean }) => a.isCashAccount,
            );
            // Filter by codes seeded in seed-coa.ts
            const arAccounts = coa.filter((a: { code: string }) =>
                a.code.startsWith('112'),
            ); // Accounts Receivable group
            const apAccounts = coa.filter((a: { code: string }) =>
                a.code.startsWith('211'),
            ); // Accounts Payable group

            const getBalance = async (accs: { id: string }[]) => {
                let total = 0;
                for (const a of accs) {
                    total += await AccountingService.getAccountBalance(a.id);
                }
                return total;
            };

            const [cashBalance, arBalance, apBalance] = await Promise.all([
                getBalance(cashAccounts),
                getBalance(arAccounts),
                getBalance(apAccounts),
            ]);

            // 4. Recent Journals
            const recentJournalsRes = await AccountingService.getJournals({
                status: 'POSTED',
                limit: 5,
            });

            return serializeData({
                performance: {
                    revenue: performance.totalRevenue,
                    expense:
                        performance.totalCOGS +
                        performance.totalOpEx +
                        performance.totalOther,
                    netIncome: performance.netIncome,
                },
                balances: {
                    cash: cashBalance,
                    ar: arBalance,
                    ap: apBalance,
                },
                recentJournals: recentJournalsRes.data,
            });
        });
    },
);
