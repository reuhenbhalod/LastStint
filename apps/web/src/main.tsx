import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, routeOf } from './App.js';
import { trackVisit } from './data/track.js';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

// The visit ping (docs/admin-tracking-spec.md T3): once per page load, outside React so
// StrictMode can't send it twice; it's sent after this task and never blocks the render.
trackVisit(routeOf(location.pathname).page);

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
