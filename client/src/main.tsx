import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';

// StrictMode renders components twice in development to surface side-effect bugs early
// (for example an effect that subscribes to a socket without cleaning up). No effect in production.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
