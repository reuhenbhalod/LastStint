import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, routeOf } from './App.js';
import { stripCampaign, trackVisit } from './data/track.js';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

// The visit ping (docs/admin-tracking-spec.md T3): once per page load, outside React so
// StrictMode can't send it twice; it's sent after this task and never blocks the render.
trackVisit(routeOf(location.pathname).page);
// A marketing link's ?c= tag (laststint-marketing docs/spec.md §11.5) has been read by the visit;
// take it out of the address bar before anything renders, on every page (the admin page sends no
// visit, but an admin link shouldn't keep the tag either).
stripCampaign(location, history);

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
