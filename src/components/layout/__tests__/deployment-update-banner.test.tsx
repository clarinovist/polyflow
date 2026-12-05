// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeploymentUpdateBanner } from '../deployment-update-banner';

const fetchMock = vi.fn();

function serverAnswers(deploymentId: string | null) {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ deploymentId }) });
}

async function returnToTab() {
    await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
    });
}

beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    document.documentElement.dataset.dplId = 'old-build';
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.dplId;
});

describe('DeploymentUpdateBanner', () => {
    it('asks for a reload once the server runs a newer deployment', async () => {
        serverAnswers('new-build');
        render(<DeploymentUpdateBanner />);
        expect(screen.queryByRole('alert')).toBeNull();
        await returnToTab();
        expect(screen.getByRole('alert').textContent).toContain('Aplikasi sudah diperbarui');
        expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeTruthy();
    });

    it('stays hidden while the deployment matches', async () => {
        serverAnswers('old-build');
        render(<DeploymentUpdateBanner />);
        await returnToTab();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('stays hidden when the version check fails', async () => {
        fetchMock.mockRejectedValue(new TypeError('fetch failed'));
        render(<DeploymentUpdateBanner />);
        await returnToTab();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('does not poll at all when the page carries no deployment id', async () => {
        delete document.documentElement.dataset.dplId;
        serverAnswers('new-build');
        render(<DeploymentUpdateBanner />);
        await returnToTab();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('throttles repeated focus checks', async () => {
        serverAnswers('old-build');
        render(<DeploymentUpdateBanner />);
        await returnToTab();
        await returnToTab();
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});
