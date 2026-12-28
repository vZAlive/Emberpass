// Which map this page is showing. Chosen by ?map= or the last choice; switching reloads the page.
export const MAPS = { alpine: 'Alpine Escape', himalaya: 'Himalayan Pass' };
let id = 'alpine';
try {
  const q = new URLSearchParams(location.search).get('map') || localStorage.getItem('emberpass.map');
  if (Object.hasOwn(MAPS, q)) id = q;
} catch { /* no browser (tests) or storage blocked */ }
export const MAP = id;
export function switchMap(next, code) {
  try { localStorage.setItem('emberpass.map', next); } catch { /* URL still carries it */ }
  const q = new URLSearchParams(location.search);
  q.set('map', next); if (code) q.set('room', code); else q.delete('room');
  location.search = q.toString();
}
