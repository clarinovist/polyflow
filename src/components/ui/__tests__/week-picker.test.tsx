// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WeekPicker } from '../week-picker';

const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

afterEach(cleanup);

describe('WeekPicker', () => {
    it('labels the Monday–Sunday week by its calendar dates', () => {
        render(
            <WeekPicker
                currentDate={utc('2026-12-16')}
                onDateChange={vi.fn()}
            />,
        );

        // Akhir minggu (Minggu 23.59 UTC) tidak boleh bergeser ke Senin di zona WIB.
        expect(screen.getByText('14 Des — 20 Des 2026')).toBeTruthy();
    });

    it('follows a custom first day of the week', () => {
        const onDateChange = vi.fn();
        render(
            <WeekPicker
                currentDate={utc('2026-12-16')}
                onDateChange={onDateChange}
                weekStartDay={6}
            />,
        );

        expect(screen.getByText('12 Des — 18 Des 2026')).toBeTruthy();

        const [prev, next] = screen.getAllByRole('button');
        fireEvent.click(next);
        fireEvent.click(prev);

        const weeks = onDateChange.mock.calls.map(([week]) => [
            isoDay(week.from),
            isoDay(week.to),
        ]);
        expect(weeks).toEqual([
            ['2026-12-19', '2026-12-25'],
            ['2026-12-05', '2026-12-11'],
        ]);
    });

    it('uses the server date to decide what "Minggu Ini" is', () => {
        const onDateChange = vi.fn();
        const today = utc('2026-12-15');
        const { rerender } = render(
            <WeekPicker
                currentDate={utc('2026-12-14')}
                onDateChange={onDateChange}
                today={today}
            />,
        );
        const thisWeek = () =>
            screen.getByRole('button', {
                name: 'Minggu Ini',
            }) as HTMLButtonElement;
        expect(thisWeek().disabled).toBe(true);

        rerender(
            <WeekPicker
                currentDate={utc('2026-12-07')}
                onDateChange={onDateChange}
                today={today}
            />,
        );
        expect(thisWeek().disabled).toBe(false);
        fireEvent.click(thisWeek());

        expect(isoDay(onDateChange.mock.calls[0][0].from)).toBe('2026-12-14');
    });

    it('steps through a special cut-off without skipping a period', () => {
        const onDateChange = vi.fn();
        const cutoffs = [
            {
                cutoffDate: '2026-12-29',
                minDaysPresent: 5,
                nextMinDaysPresent: null,
                bpjs: 'THIS_PERIOD' as const,
            },
        ];
        const picker = (currentDate: Date) => (
            <WeekPicker
                currentDate={currentDate}
                onDateChange={onDateChange}
                weekStartDay={5}
                cutoffs={cutoffs}
            />
        );
        const { rerender } = render(picker(utc('2026-12-25')));
        expect(screen.getByText('25 Des — 29 Des 2026')).toBeTruthy();
        fireEvent.click(screen.getAllByRole('button')[1]);

        rerender(picker(utc('2027-01-08')));
        fireEvent.click(screen.getAllByRole('button')[0]);

        for (const [week] of onDateChange.mock.calls) {
            expect([isoDay(week.from), isoDay(week.to)]).toEqual([
                '2026-12-30',
                '2027-01-07',
            ]);
        }
        expect(onDateChange).toHaveBeenCalledTimes(2);
    });
});
