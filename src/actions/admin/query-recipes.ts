'use server';

import type { AssistantQueryRecipeStatus } from '@prisma/client';
import { auth } from '@/auth';
import { ValidationError } from '@/lib/errors/errors';
import {
    approveRecipe,
    listRecipes,
    listTenantsForTestRun,
    rejectRecipe,
    retireRecipe,
    saveRecipe,
    testRunRecipe,
} from '@/lib/bot/recipes/recipe-admin';

async function requireSuperAdminId(): Promise<string> {
    const session = await auth();
    const user = session?.user as
        | { id?: string; isSuperAdmin?: boolean }
        | undefined;
    if (!user?.id || !user.isSuperAdmin) {
        throw new ValidationError(
            'Hanya super-admin yang dapat mengelola resep query.',
        );
    }
    return user.id;
}

export async function listQueryRecipes(status?: AssistantQueryRecipeStatus) {
    await requireSuperAdminId();
    return listRecipes(status);
}

export async function listQueryRecipeTenants() {
    await requireSuperAdminId();
    return listTenantsForTestRun();
}

export async function saveQueryRecipe(input: unknown, id?: string) {
    const userId = await requireSuperAdminId();
    return saveRecipe(input, userId, id);
}

export async function approveQueryRecipe(id: string, note?: string) {
    const userId = await requireSuperAdminId();
    return approveRecipe(id, userId, note);
}

export async function rejectQueryRecipe(id: string, note?: string) {
    const userId = await requireSuperAdminId();
    return rejectRecipe(id, userId, note);
}

export async function retireQueryRecipe(id: string, note?: string) {
    const userId = await requireSuperAdminId();
    return retireRecipe(id, userId, note);
}

export async function testRunQueryRecipe(
    id: string,
    tenantId: string,
    params: Record<string, unknown>,
) {
    await requireSuperAdminId();
    return testRunRecipe(id, tenantId, params);
}
