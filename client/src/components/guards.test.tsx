import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionCheck, WAKING_UP_AFTER_MS } from './guards';

describe('SessionCheck', () => {
  afterEach(() => vi.useRealTimers());

  it('explains a slow start (a sleeping free-tier API) after a few seconds', () => {
    vi.useFakeTimers();
    render(<SessionCheck />);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByText(/waking up the server/i)).not.toBeInTheDocument();

    act(() => vi.advanceTimersByTime(WAKING_UP_AFTER_MS));
    expect(screen.getByText(/waking up the server/i)).toBeInTheDocument();
  });
});
