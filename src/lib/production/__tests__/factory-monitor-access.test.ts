import { describe, expect, it } from 'vitest';
import {
    assertFactoryMonitorAccess,
    canViewFactoryMonitor,
} from '../factory-monitor-access';

const MONITOR_PERMISSIONS = [
    '/production/daily',
    '/warehouse/inventory',
    '/purchasing/requests',
    '/purchasing/orders',
];
const NOT_ALLOWED_MESSAGE =
    'Hanya kepala pabrik atau admin yang dapat melihat ringkasan eksekutif.';
const INCOMPLETE_MESSAGE = 'Izin monitoring eksekutif kepala pabrik belum lengkap.';

describe('assertFactoryMonitorAccess', () => {
    it('lets an admin through without checking resources', () => {
        expect(() =>
            assertFactoryMonitorAccess({ role: 'ADMIN' }, []),
        ).not.toThrow();
    });

    it('lets a factory manager with every monitor resource through', () => {
        expect(() =>
            assertFactoryMonitorAccess(
                { role: 'FACTORY_MANAGER' },
                MONITOR_PERMISSIONS,
            ),
        ).not.toThrow();
    });

    it('accepts a factory manager whose permissions are ALL', () => {
        expect(() =>
            assertFactoryMonitorAccess({ role: 'FACTORY_MANAGER' }, 'ALL'),
        ).not.toThrow();
    });

    it('accepts a parent grant that covers every monitor resource', () => {
        expect(() =>
            assertFactoryMonitorAccess({ role: 'FACTORY_MANAGER' }, [
                '/production',
                '/warehouse',
                '/purchasing',
            ]),
        ).not.toThrow();
    });

    it('accepts a factory manager given through the roles list', () => {
        expect(() =>
            assertFactoryMonitorAccess(
                { roles: ['FACTORY_MANAGER'] },
                MONITOR_PERMISSIONS,
            ),
        ).not.toThrow();
    });

    it('rejects a factory manager missing one monitor resource', () => {
        const permissions = MONITOR_PERMISSIONS.filter(
            (path) => path !== '/purchasing/orders',
        );

        expect(() =>
            assertFactoryMonitorAccess({ role: 'FACTORY_MANAGER' }, permissions),
        ).toThrow(INCOMPLETE_MESSAGE);
    });

    it('rejects a factory manager without any resources', () => {
        expect(() =>
            assertFactoryMonitorAccess({ role: 'FACTORY_MANAGER' }, []),
        ).toThrow(INCOMPLETE_MESSAGE);
    });

    it('rejects operational roles that are not factory managers', () => {
        expect(() =>
            assertFactoryMonitorAccess(
                { role: 'PRODUCTION' },
                MONITOR_PERMISSIONS,
            ),
        ).toThrow(NOT_ALLOWED_MESSAGE);
    });

    it('rejects a user without any role', () => {
        expect(() =>
            assertFactoryMonitorAccess({}, MONITOR_PERMISSIONS),
        ).toThrow(NOT_ALLOWED_MESSAGE);
    });
});

describe('canViewFactoryMonitor', () => {
    it('is true for admin and factory manager', () => {
        expect(canViewFactoryMonitor({ role: 'ADMIN' })).toBe(true);
        expect(canViewFactoryMonitor({ role: 'FACTORY_MANAGER' })).toBe(true);
    });

    it('is false for operational roles and users without a role', () => {
        expect(canViewFactoryMonitor({ role: 'PRODUCTION' })).toBe(false);
        expect(canViewFactoryMonitor({})).toBe(false);
    });
});
