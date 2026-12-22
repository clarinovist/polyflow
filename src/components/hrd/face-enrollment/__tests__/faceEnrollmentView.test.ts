import { describe, expect, it } from 'vitest';
import {
    buildFilterOptions,
    describeStatuses,
    filterEmployees,
} from '../faceEnrollmentView';
import { EMPLOYEES } from './faceEnrollmentFixtures';

const names = (list: typeof EMPLOYEES) => list.map((e) => e.name);

describe('faceEnrollmentView', () => {
    it('labels an employee without data, with selfies, and with HRD photos', () => {
        expect(EMPLOYEES.map(describeStatuses)).toEqual([
            ['Belum ada'],
            ['Dari selfie (4)'],
            ['Foto HRD (1)', 'Dari selfie (2)'],
        ]);
    });

    it('keeps the filters exclusive, HRD photos taking precedence', () => {
        expect(names(filterEmployees(EMPLOYEES, 'none', ''))).toEqual(['Contoh Satu']);
        expect(names(filterEmployees(EMPLOYEES, 'selfie', ''))).toEqual(['Contoh Dua']);
        expect(names(filterEmployees(EMPLOYEES, 'hrd', ''))).toEqual(['Contoh Tiga']);
        expect(filterEmployees(EMPLOYEES, 'all', '')).toHaveLength(3);
    });

    it('searches name and code without caring about case or spaces', () => {
        expect(names(filterEmployees(EMPLOYEES, 'all', '  DUA '))).toEqual(['Contoh Dua']);
        expect(names(filterEmployees(EMPLOYEES, 'all', 'emp-c'))).toEqual(['Contoh Tiga']);
        expect(filterEmployees(EMPLOYEES, 'none', 'dua')).toEqual([]);
    });

    it('counts each filter', () => {
        expect(buildFilterOptions(EMPLOYEES).map((o) => [o.label, o.count])).toEqual([
            ['Semua', 3],
            ['Belum ada', 1],
            ['Dari selfie', 1],
            ['Foto HRD', 1],
        ]);
    });
});
