// @vitest-environment jsdom

import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
    default: ({
        children,
        ...props
    }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
        <a {...props}>{children}</a>
    ),
}));
vi.mock('@/components/mobile/LiveMobileConnectivity', () => ({
    LiveMobileConnectivity: () => null,
}));
vi.mock('@/components/support/polyflow-chat-panel', () => ({
    PolyflowChatPanel: (props: { initialQuestion?: string }) => (
        <div
            data-testid="chat-panel"
            data-initial-question={props.initialQuestion ?? ''}
        />
    ),
}));

import AdminAskPage from '../ask/page';

afterEach(cleanup);

async function renderAsk(params: Record<string, string | string[]>) {
    render(await AdminAskPage({ searchParams: Promise.resolve(params) }));
}

describe('admin Tanya page', () => {
    it('renders one route heading and the five suggested questions', async () => {
        await renderAsk({});

        expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tanya');
        expect(screen.getAllByRole('link')).toHaveLength(5);
        expect(
            screen.getByRole('link', { name: 'Siapa paling lama belum bayar?' }).getAttribute('href'),
        ).toBe('/mobile/admin/ask?q=Siapa%20paling%20lama%20belum%20bayar%3F');
    });

    it('passes the question from the query string to the chat panel', async () => {
        await renderAsk({ q: 'Penjualan bulan ini?' });

        expect(
            screen.getByTestId('chat-panel').getAttribute('data-initial-question'),
        ).toBe('Penjualan bulan ini?');
    });

    it('ignores a repeated q parameter instead of forwarding it', async () => {
        await renderAsk({ q: ['satu', 'dua'] });

        expect(
            screen.getByTestId('chat-panel').getAttribute('data-initial-question'),
        ).toBe('');
    });

    it('caps the forwarded question at 500 characters', async () => {
        await renderAsk({ q: 'x'.repeat(600) });

        expect(
            screen.getByTestId('chat-panel').getAttribute('data-initial-question')?.length,
        ).toBe(500);
    });

    it('shows the approved query recipe footer', async () => {
        await renderAsk({});

        expect(
            screen.getByText(/resep query yang sudah disetujui/),
        ).toBeTruthy();
    });
});
