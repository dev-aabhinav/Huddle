import { useAppDispatch, useAppSelector } from '../app/hooks';
import { themeToggled } from '../features/theme/themeSlice';

export function ThemeToggle() {
  const theme = useAppSelector((s) => s.theme.theme);
  const dispatch = useAppDispatch();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className="btn-ghost"
      onClick={() => dispatch(themeToggled())}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
    >
      <span aria-hidden="true">{theme === 'dark' ? '☀️' : '🌙'}</span>
    </button>
  );
}
