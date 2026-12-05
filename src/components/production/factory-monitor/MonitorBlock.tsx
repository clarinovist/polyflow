import type { ReactNode } from 'react';
import type { MonitorSection } from '@/services/production/factory-monitor/types';
import { SectionUnavailable } from './SectionUnavailable';

interface Props<T> {
    id: string;
    title: string;
    section: MonitorSection<T>;
    children: (data: T) => ReactNode;
}

/** One monitor block: heading, then its body, or an honest unavailable note. */
export function MonitorBlock<T>({ id, title, section, children }: Props<T>) {
    return (
        <section className="min-w-0 space-y-3" aria-labelledby={id}>
            <h3 id={id} className="text-sm font-semibold">
                {title}
            </h3>
            {section.status === 'AVAILABLE' ? (
                children(section.data)
            ) : (
                <SectionUnavailable label={title} />
            )}
        </section>
    );
}
