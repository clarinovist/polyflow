'use client';

import dynamic from 'next/dynamic';
import { Role } from '@prisma/client';
import { isTenantAdmin } from '@/lib/auth/roles';
import { GeneralSettings } from './GeneralSettings';
import { UsersTab } from './UsersTab';
import { AccessControlTab } from './AccessControlTab';
import { CompanySettings } from './CompanySettings';
import { KioskFeatureSettings } from './KioskFeatureSettings';
import { ShellCloseSettings } from './ShellCloseSettings';
import { ConversionCostSettings } from './ConversionCostSettings';
import { RoutingFeatureSettings } from './RoutingFeatureSettings';
import { NotificationSettings } from './NotificationSettings';
import { VisitGeofenceSettingsPanel } from './VisitGeofenceSettings';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
    Settings as SettingsIcon,
    User,
    Users,
    Lock,
    Monitor,
    Building2,
    Bell,
    CalendarCheck,
    Wrench,
    Calculator,
    LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/utils';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { settingsLabels } from '@/lib/labels';

const AttendanceSettingsPanel = dynamic(
    () =>
        import('@/components/hrd/AttendanceSettings').then((m) => ({
            default: m.AttendanceSettingsPanel,
        })),
    { ssr: false },
);

interface SettingsTabsProps {
    currentUserRole: Role;
    currentUserRoles: string[];
    currentUserId?: string;
    tenantName?: string;
    currentUserName?: string;
    currentUserEmail?: string;
    currentUserLocale?: string;
    currentUserAvatarUrl?: string | null;
    currentUserAuthMode?: 'LOCAL' | 'CENTRAL';
    appVersion?: string;
    environment?: string;
    /** Active module keys for this tenant. Used to filter Access Control UI. */
    activeModules?: string[];
    centralSsoEnabled?: boolean;
}

type TabValue =
    | 'general'
    | 'company'
    | 'notifications'
    | 'users'
    | 'access'
    | 'attendance'
    | 'kiosk'
    | 'costing'
    | 'system';

interface TabItem {
    value: TabValue;
    label: string;
    icon: LucideIcon;
    description: string;
}

export function SettingsTabs({
    currentUserRole,
    currentUserRoles,
    currentUserId,
    tenantName,
    currentUserName,
    currentUserEmail,
    currentUserLocale,
    currentUserAvatarUrl,
    currentUserAuthMode,
    appVersion,
    environment,
    activeModules,
    centralSsoEnabled = false,
}: SettingsTabsProps) {
    const isAdmin = isTenantAdmin({
        role: currentUserRole,
        roles: currentUserRoles,
    });
    const searchParams = useSearchParams();
    const router = useRouter();
    const pathname = usePathname();

    const activeTab = (searchParams.get('tab') as TabValue) || 'general';

    const setActiveTab = (tab: TabValue) => {
        // Clean update of URL query param
        const params = new URLSearchParams(searchParams.toString());
        params.set('tab', tab);
        router.push(`${pathname}?${params.toString()}`);
    };

    const tabs: TabItem[] = [
        {
            value: 'general',
            label: settingsLabels.general,
            icon: User,
            description: settingsLabels.generalDesc,
        },
        {
            value: 'notifications',
            label: settingsLabels.notifications,
            icon: Bell,
            description: settingsLabels.notificationsDesc,
        },
        ...(isAdmin
            ? [
                  {
                      value: 'company',
                      label: settingsLabels.company,
                      icon: Building2,
                      description: settingsLabels.companyDesc,
                  } as TabItem,
                  {
                      value: 'users',
                      label: settingsLabels.users,
                      icon: Users,
                      description: settingsLabels.usersDesc,
                  } as TabItem,
                  {
                      value: 'access',
                      label: settingsLabels.accessControl,
                      icon: Lock,
                      description: settingsLabels.accessControlDesc,
                  } as TabItem,
                  {
                      value: 'attendance',
                      label: settingsLabels.attendance,
                      icon: CalendarCheck,
                      description: settingsLabels.attendanceDesc,
                  } as TabItem,
                  {
                      value: 'kiosk',
                      label: settingsLabels.kioskProduksi,
                      icon: Wrench,
                      description: settingsLabels.kioskProduksiDesc,
                  } as TabItem,
                  {
                      value: 'costing',
                      label: settingsLabels.biayaProduksi,
                      icon: Calculator,
                      description: settingsLabels.biayaProduksiDesc,
                  } as TabItem,
              ]
            : []),
        {
            value: 'system',
            label: settingsLabels.system,
            icon: Monitor,
            description: settingsLabels.systemDesc,
        },
    ];

    const renderContent = () => {
        switch (activeTab) {
            case 'general':
                return (
                    <GeneralSettings
                        tenantName={tenantName}
                        userName={currentUserName}
                        userEmail={currentUserEmail}
                        userLocale={currentUserLocale}
                        userAvatarUrl={currentUserAvatarUrl}
                        authMode={currentUserAuthMode}
                    />
                );
            case 'notifications':
                return <NotificationSettings />;
            case 'company':
                return isAdmin ? <CompanySettings /> : null;
            case 'users':
                return isAdmin ? (
                    <UsersTab
                        currentUserId={currentUserId}
                        centralSsoEnabled={centralSsoEnabled}
                    />
                ) : null;
            case 'access':
                return isAdmin ? (
                    <AccessControlTab activeModules={activeModules} />
                ) : null;
            case 'attendance':
                return isAdmin ? (
                    <div className="space-y-4">
                        <AttendanceSettingsPanel />
                        <VisitGeofenceSettingsPanel />
                    </div>
                ) : null;
            case 'kiosk':
                return isAdmin ? (
                    <div className="space-y-4">
                        <KioskFeatureSettings />
                        <ShellCloseSettings />
                        <RoutingFeatureSettings />
                    </div>
                ) : null;
            case 'costing':
                return isAdmin ? <ConversionCostSettings /> : null;
            case 'system':
                return (
                    <Card className="max-w-2xl">
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2">
                                <SettingsIcon className="h-5 w-5" />
                                {settingsLabels.systemInfo}
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <div className="grid grid-cols-2 gap-4 py-2 border-b">
                                <span className="text-sm font-medium">
                                    {settingsLabels.erpVersion}
                                </span>
                                <span className="text-sm text-muted-foreground text-right">
                                    {appVersion ? `v${appVersion}` : '—'}
                                </span>
                            </div>
                            <div className="grid grid-cols-2 gap-4 py-2 border-b">
                                <span className="text-sm font-medium">
                                    {settingsLabels.environment}
                                </span>
                                <span className="text-sm text-muted-foreground text-right capitalize">
                                    {environment || '—'}
                                </span>
                            </div>
                            <div className="grid grid-cols-2 gap-4 py-2">
                                <span className="text-sm font-medium">
                                    {settingsLabels.serverStatus}
                                </span>
                                <span className="text-sm text-green-500 font-medium text-right">
                                    {settingsLabels.online}
                                </span>
                            </div>
                        </CardContent>
                    </Card>
                );
            default:
                return null;
        }
    };

    return (
        <div className="min-w-0 max-w-full">
            <nav
                className="mb-6 flex max-w-full gap-1 overflow-x-auto border-b px-1 pb-1 scrollbar-thin focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                role="tablist"
                aria-label="Settings sections"
                tabIndex={0}
            >
                {tabs.map((tab) => {
                    const isActive = activeTab === tab.value;
                    return (
                        <button
                            key={tab.value}
                            role="tab"
                            aria-selected={isActive}
                            aria-current={isActive ? 'page' : undefined}
                            onClick={() => setActiveTab(tab.value as TabValue)}
                            className={cn(
                                'inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                                isActive
                                    ? 'border-primary text-foreground'
                                    : 'border-transparent text-muted-foreground hover:text-foreground hover:border-muted-foreground/30',
                            )}
                        >
                            <tab.icon className="h-4 w-4" />
                            {tab.label}
                        </button>
                    );
                })}
            </nav>
            <div className="min-w-0 max-w-full overflow-x-auto">
                {renderContent()}
            </div>
        </div>
    );
}
