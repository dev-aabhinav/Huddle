// Adds DOM matchers such as expect(element).toBeInTheDocument() to Vitest's expect,
// and unmounts rendered components after each test so tests stay independent.
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => cleanup());
