/**
 * Kept apart from recipe-tools.ts so config loading can validate broker
 * allowlists without importing the prisma-backed recipe store.
 */
export const RUN_APPROVED_QUERY_TOOL = 'run_approved_query';
