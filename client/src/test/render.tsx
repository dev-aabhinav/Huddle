import { render } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { App } from '../App';
import { makeStore } from '../app/store';
import { routes } from '../routes';

/**
 * Render the whole app at a URL, with a fresh store. A memory router keeps the URL in memory
 * (no real browser history), so each test starts wherever it wants.
 */
export function renderApp(url = '/') {
  const store = makeStore();
  const router = createMemoryRouter(routes, { initialEntries: [url] });
  const utils = render(<App store={store} router={router} />);
  return { ...utils, store, router };
}
