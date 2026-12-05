interface Props {
    label: string;
}

/** Honest gap for a block the server could not read: shown instead of a zero. */
export function SectionUnavailable({ label }: Props) {
    return (
        <p
            role="status"
            className="rounded-lg border border-dashed border-amber-500 bg-amber-50 px-3 py-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
        >
            {`${label} tidak tersedia. Nilai tidak diganti dengan nol.`}
        </p>
    );
}
