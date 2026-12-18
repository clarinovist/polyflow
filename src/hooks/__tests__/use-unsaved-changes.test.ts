// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useUnsavedChanges } from '../use-unsaved-changes';

describe('useUnsavedChanges', () => {
    it('runs the action at once when there are no unsaved changes', () => {
        const action = vi.fn();
        const { result } = renderHook(() => useUnsavedChanges(false));
        act(() => result.current.request(action));
        expect(action).toHaveBeenCalledTimes(1);
        expect(result.current.prompt).toBeNull();
    });

    it('asks first when dirty, then cancels or confirms exactly once', () => {
        const action = vi.fn();
        const { result } = renderHook(() => useUnsavedChanges(true, 'Buang?'));
        act(() => result.current.request(action));
        expect(result.current.prompt).toBe('Buang?');
        expect(action).not.toHaveBeenCalled();
        act(() => result.current.cancel());
        expect(result.current.prompt).toBeNull();
        act(() => result.current.request(action, 'Ganti periode?'));
        expect(result.current.prompt).toBe('Ganti periode?');
        act(() => result.current.confirm());
        act(() => result.current.confirm());
        expect(action).toHaveBeenCalledTimes(1);
    });

    it('blocks reload only while dirty and removes the listener when clean', () => {
        const { rerender } = renderHook(({ dirty }) => useUnsavedChanges(dirty), {
            initialProps: { dirty: true },
        });
        const before = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(before);
        expect(before.defaultPrevented).toBe(true);
        rerender({ dirty: false });
        const after = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(after);
        expect(after.defaultPrevented).toBe(false);
    });

    it('intercepts same-tab links to another page but not modifier clicks or the same page', () => {
        const { result } = renderHook(() => useUnsavedChanges(true));
        const other = document.createElement('a');
        other.href = '/hrd/employees';
        const same = document.createElement('a');
        same.href = window.location.pathname + window.location.search;
        document.body.append(other, same);

        const plain = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        act(() => {
            other.dispatchEvent(plain);
        });
        expect(plain.defaultPrevented).toBe(true);
        expect(result.current.prompt).not.toBeNull();
        act(() => result.current.cancel());

        const withCtrl = new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
            ctrlKey: true,
        });
        other.addEventListener('click', (e) => e.preventDefault(), { once: true });
        act(() => {
            other.dispatchEvent(withCtrl);
        });
        expect(result.current.prompt).toBeNull();

        const samePage = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        same.addEventListener('click', (e) => e.preventDefault(), { once: true });
        act(() => {
            same.dispatchEvent(samePage);
        });
        expect(result.current.prompt).toBeNull();
        other.remove();
        same.remove();
    });
});
