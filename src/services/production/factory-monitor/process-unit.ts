import { PROCESS_KEYS, type ProcessKey } from '@/lib/production/process-keys';
import type { ProcessUnit } from './types';

export function processUnitKey(process: ProcessKey, unit: string): string {
    return `${process}|${unit}`;
}

export function processRank(process: ProcessKey): number {
    return PROCESS_KEYS.indexOf(process);
}

/** Process order MIXING, EXTRUSION, PACKING, OTHER; then unit label. */
export function compareProcessThenUnit(a: ProcessUnit, b: ProcessUnit): number {
    return (
        processRank(a.process) - processRank(b.process) ||
        a.unit.localeCompare(b.unit, 'id')
    );
}
