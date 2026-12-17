import { createSlice } from '@reduxjs/toolkit';

export type Theme = 'light' | 'dark';
export const THEME_STORAGE_KEY = 'huddle-theme';

/**
 * The starting theme: what the user chose last time, else the operating system's preference.
 * index.html runs the same logic in a tiny inline script BEFORE React loads, so the page never
 * flashes white before turning dark.
 */
export function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // localStorage can throw (privacy modes); fall through to the OS preference.
  }
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export const themeSlice = createSlice({
  name: 'theme',
  initialState: () => ({ theme: initialTheme() }),
  reducers: {
    themeToggled(state) {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
    },
  },
});

export const { themeToggled } = themeSlice.actions;

/** Apply a theme to the page and remember it. Called from a store listener (app/store.ts). */
export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Not fatal: the theme just won't be remembered.
  }
}
