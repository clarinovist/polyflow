/** Conservative markers for unresolved answers; not an accuracy classifier. */
const UNRESOLVED = [
    /tidak tahu/i,
    /tidak yakin/i,
    /maaf.*tidak bisa/i,
    /tidak memiliki informasi/i,
    /(?:tidak|belum) tersedia/i,
    /belum (?:dapat|bisa) (?:dipastikan|memastikan)/i,
    /(?:tidak|belum) (?:ada|menemukan|ditemukan).{0,90}(?:panduan|artikel|informasi|data)/i,
    /(?:tidak|belum) (?:punya|memiliki) (?:akses|dasar|panduan)/i,
    /(?:bisa|boleh) (?:diperjelas|sebutkan|jelaskan).{0,100}\?/i,
];
export function hasUnresolvedAnswer(answer: string): boolean {
    return UNRESOLVED.some((pattern) => pattern.test(answer));
}

/** The answer says no guide article covers the question; feeds auto-learn only. */
const KNOWLEDGE_GAP = [
    /(?:tidak|belum) (?:ada|menemukan|ditemukan)[^.\n]{0,90}(?:panduan|artikel)/i,
    /(?:panduan|artikel)[^.\n]{0,90}(?:tidak|belum) (?:ada|ditemukan|tersedia)/i,
    /knowledge base[^.\n]{0,90}(?:tidak|belum) (?:ada|menemukan|ditemukan|punya|memuat)/i,
];
export function isKnowledgeGap(answer: string): boolean {
    const plain = answer.replace(/[*_`]/g, '');
    return KNOWLEDGE_GAP.some((pattern) => pattern.test(plain));
}
