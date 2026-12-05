// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ErrorPage from '../error';

afterEach(cleanup);

function staleActionError() {
    const error = new Error('Server Action "abc" was not found on the server.');
    error.name = 'UnrecognizedActionError';
    return error;
}

describe('app error boundary', () => {
    it('offers a reload when a stale tab calls a removed Server Action', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        render(<ErrorPage error={staleActionError()} reset={vi.fn()} />);
        expect(screen.getByText('Pembaruan Sistem')).toBeTruthy();
        expect(screen.getByRole('button', { name: /Muat Ulang Halaman/ })).toBeTruthy();
    });

    it('keeps the retry path for ordinary errors', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        render(<ErrorPage error={new Error('boom')} reset={vi.fn()} />);
        expect(screen.queryByText('Pembaruan Sistem')).toBeNull();
        expect(screen.getByRole('button', { name: /Try Again/ })).toBeTruthy();
    });
});
