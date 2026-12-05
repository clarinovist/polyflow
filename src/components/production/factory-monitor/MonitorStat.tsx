interface Props {
    label: string;
    value: string;
    hint?: string;
}

export function MonitorStat({ label, value, hint }: Props) {
    return (
        <div className="min-w-0 rounded-lg border bg-card p-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="text-xl font-semibold tabular-nums">{value}</p>
            {hint ? (
                <p className="text-xs text-muted-foreground">{hint}</p>
            ) : null}
        </div>
    );
}
