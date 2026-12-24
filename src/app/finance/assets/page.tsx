import type { ComponentProps } from 'react';
import {
    getAssets,
    getMissedDepreciationMonths,
} from '@/actions/finance/asset-actions';
import { getAccounts } from '@/actions/finance/account-actions';
import { getLocations } from '@/actions/inventory/locations';
import { AssetListClient } from '@/components/finance/assets/AssetListClient';

type InitialAssets = ComponentProps<typeof AssetListClient>['initialAssets'];

export default async function AssetsPage() {
    const assetsRes = await getAssets();
    const accountsRes = await getAccounts();
    const locationsRes = await getLocations();
    const missedRes = await getMissedDepreciationMonths();

    const assets = (
        assetsRes.success && assetsRes.data ? assetsRes.data : []
    ) as InitialAssets;
    const accounts =
        accountsRes.success && accountsRes.data ? accountsRes.data : [];

    // Locations are optional context; the form still works without them.
    const locations = (
        locationsRes.success && locationsRes.data ? locationsRes.data : []
    ).map(({ id, name }) => ({ id, name }));

    return (
        <AssetListClient
            initialAssets={assets}
            accounts={accounts}
            locations={locations}
            missedMonths={missedRes.success ? missedRes.data : []}
            missedMonthsError={missedRes.success ? null : missedRes.error}
        />
    );
}
