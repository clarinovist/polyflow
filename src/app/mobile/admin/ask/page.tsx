import Link from 'next/link';
import { MobileSectionHeader } from '@/components/mobile';
import { ROUTE_HEADING_CLASS } from '@/components/mobile/mobile-heading-styles';
import { PolyflowChatPanel } from '@/components/support/polyflow-chat-panel';

const ASK_ROUTE = '/mobile/admin/ask';
const ASK_QUESTION_MAX_LENGTH = 500;
const SUGGESTED_QUESTIONS = [
    'Penjualan bulan ini?',
    'Siapa paling lama belum bayar?',
    'Mesin mana yang henti?',
    'Bahan apa yang mau habis?',
    'Kas cukup berapa lama?',
] as const;

export default async function AdminAskPage({
    searchParams,
}: {
    searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
    const params = await searchParams;
    const question =
        typeof params.q === 'string'
            ? params.q.slice(0, ASK_QUESTION_MAX_LENGTH)
            : undefined;

    return (
        <div className="space-y-4">
            <MobileSectionHeader
                level={1}
                title="Tanya"
                className={ROUTE_HEADING_CLASS}
            />
            <nav
                aria-label="Saran pertanyaan"
                className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
            >
                {SUGGESTED_QUESTIONS.map((suggestion) => (
                    <Link
                        key={suggestion}
                        href={`${ASK_ROUTE}?q=${encodeURIComponent(suggestion)}`}
                        className="inline-flex min-h-11 shrink-0 items-center rounded-full border bg-card px-4 text-sm font-medium active:scale-[0.99]"
                    >
                        {suggestion}
                    </Link>
                ))}
            </nav>
            {/* key: pertanyaan baru dari pintasan harus memulai ulang panel. */}
            <PolyflowChatPanel
                key={question ?? ''}
                embedded
                initialQuestion={question}
            />
            <p className="text-xs text-muted-foreground">
                Jawaban dari asisten PolyFlow memakai resep query yang sudah
                disetujui.
            </p>
        </div>
    );
}
