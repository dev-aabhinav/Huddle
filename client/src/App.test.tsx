import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from './App';

describe('App', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows the API as up when /api/health answers 200', async () => {
    // Replace the browser's fetch with a fake, so the test never makes a real network call.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })));
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Huddle' })).toBeInTheDocument();
    // findBy* waits for the async state update after the fetch resolves.
    expect(await screen.findByText('up')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith('/api/health', expect.anything());
  });

  it('shows the API as down when the request fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network error')));
    render(<App />);
    expect(await screen.findByText('down')).toBeInTheDocument();
  });
});
