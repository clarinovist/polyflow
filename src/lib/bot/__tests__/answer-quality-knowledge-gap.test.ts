import { describe, it, expect } from 'vitest';
import { isKnowledgeGap } from '../answer-quality';

describe('isKnowledgeGap', () => {
    it.each([
        'Saya sudah cek Knowledge Base: belum ada artikel yang membahas cara membuat akun baru.',
        'Panduan khusus "cara close Purchase Order" belum ada di Knowledge Base yang bisa saya akses.',
        'Knowledge Base Polyflow tidak memuat peta menu atau daftar navigasi modul.',
        'di Knowledge Base **tidak ada artikel panduan khusus retur penjualan**.',
    ])('detects a missing guide: %s', (answer) => {
        expect(isKnowledgeGap(answer)).toBe(true);
    });

    it.each([
        'PO tersebut berstatus RECEIVED dan sudah diterima penuh.',
        'Berikut alur retur penjualan di Polyflow, dari panduan resmi.',
    ])('ignores answered questions: %s', (answer) => {
        expect(isKnowledgeGap(answer)).toBe(false);
    });
});
