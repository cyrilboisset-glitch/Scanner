import './style.css';
import { h, clear, toast } from './lib/dom';
import { settings, requestPersistence } from './lib/storage';
import { isNative } from './lib/native';

export interface Ctx { params: Record<string, string>; setTitle(t: string): void; go(path: string): void }
export interface Mounted { el: HTMLElement; destroy?: () => void }
type Screen = (ctx: Ctx) => Promise<Mounted> | Mounted;

const routes: { path: string; load: () => Promise<{ default: Screen }>; tab: string; title: string }[] = [
  { path: 'accueil', load: () => import('./screens/home'), tab: 'accueil', title: 'Scanner 3D' },
  { path: 'calibration', load: () => import('./screens/calibration'), tab: 'accueil', title: 'Étalonnage de la caméra' },
  { path: 'planche', load: () => import('./screens/board'), tab: 'accueil', title: 'Planche de repères' },
  { path: 'capture', load: () => import('./screens/capture'), tab: 'accueil', title: 'Capture' },
  { path: 'import', load: () => import('./screens/importer'), tab: 'accueil', title: 'Importer vidéo / photos' },
  { path: 'traitement', load: () => import('./screens/process'), tab: 'accueil', title: 'Traitement' },
  { path: 'resultat', load: () => import('./screens/result'), tab: 'scans', title: 'Résultat' },
  { path: 'bibliotheque', load: () => import('./screens/library'), tab: 'scans', title: 'Bibliothèque' },
  { path: 'outils', load: () => import('./screens/tools'), tab: 'outils', title: 'Outils' },
  { path: 'convertisseur', load: () => import('./screens/converter'), tab: 'outils', title: 'Convertisseur' },
  { path: 'pieces-test', load: () => import('./screens/testparts'), tab: 'outils', title: 'Pièces de test' },
  { path: 'autotest', load: () => import('./screens/selftest'), tab: 'outils', title: 'Test de précision' },
  { path: 'conseils', load: () => import('./screens/tips'), tab: 'outils', title: 'Conseils de capture' },
  { path: 'reglages', load: () => import('./screens/settingsScreen'), tab: 'outils', title: 'Réglages' },
];

const app = document.getElementById('app')!;
const titleEl = h('h1', null, 'Scanner 3D');
const backBtn = h('button', { class: 'btn small ghost', type: 'button', 'aria-label': 'Retour', on: { click: () => history.back() } }, '←');
const themeBtn = h('button', { class: 'btn small ghost', type: 'button', 'aria-label': 'Changer le thème', on: { click: async () => {
  const s = await settings.get(); const next = s.theme === 'dark' ? 'light' : 'dark'; await settings.set({ theme: next }); applyTheme(next);
} } }, '◐');
const main = h('main', { id: 'main', tabindex: -1 });
const tabs: [string, string, string, string][] = [['accueil', '⌂', 'Accueil', '#/accueil'], ['scans', '▣', 'Scans', '#/bibliotheque'], ['outils', '⚙', 'Outils', '#/outils']];
const nav = h('nav', { class: 'bottom', 'aria-label': 'Navigation' }, tabs.map(([k, ico, label, href]) => h('a', { href, 'data-tab': k }, h('span', { class: 'ico' }, ico), label)));
app.append(h('header', { class: 'top' }, backBtn, titleEl, themeBtn), main, nav);

function applyTheme(t: string) { document.documentElement.dataset.theme = t; const m = document.querySelector('meta[name=theme-color]'); m?.setAttribute('content', t === 'light' ? '#ffffff' : '#0f1720'); }

let current: Mounted | null = null;
let token = 0;
export function go(path: string) { location.hash = '#/' + path; }

async function render() {
  const my = ++token;
  const raw = location.hash.replace(/^#\/?/, '') || 'accueil';
  const [pathPart, query = ''] = raw.split('?');
  const segs = pathPart.split('/');
  const route = routes.find((r) => r.path === segs[0]) ?? routes[0];
  const params: Record<string, string> = Object.fromEntries(new URLSearchParams(query));
  if (segs[1]) params.id = decodeURIComponent(segs[1]);
  current?.destroy?.(); current = null; clear(main);
  titleEl.textContent = route.title;
  backBtn.classList.toggle('hide', route.path === 'accueil');
  nav.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.getAttribute('data-tab') === route.tab));
  main.append(h('p', { class: 'muted' }, 'Chargement…'));
  try {
    const mod = await route.load();
    if (my !== token) return;
    const m = await mod.default({ params, setTitle: (t) => { titleEl.textContent = t; }, go });
    if (my !== token) { m.destroy?.(); return; }
    clear(main); main.append(m.el); current = m; main.scrollTop = 0;
  } catch (e) {
    if (my !== token) return;
    // Nouvelle version déployée pendant que la page était ouverte : un module de l'ancien build n'existe plus → recharger une fois.
    if (/dynamically imported module|Importing a module script failed|error loading dynamically/i.test((e as Error).message) && !sessionStorage.getItem('reloaded-for-update')) {
      sessionStorage.setItem('reloaded-for-update', '1'); location.reload(); return;
    }
    clear(main);
    main.append(h('div', { class: 'card err' }, h('h3', null, 'Une erreur est survenue'), h('p', null, (e as Error).message), h('a', { class: 'btn', href: '#/accueil' }, 'Retour à l’accueil')));
    console.error(e);
  }
}
window.addEventListener('hashchange', render);
window.addEventListener('load', () => setTimeout(() => sessionStorage.removeItem('reloaded-for-update'), 5000));

(async () => {
  const s = await settings.get().catch(() => null);
  applyTheme(s?.theme ?? 'auto');
  requestPersistence().catch(() => undefined);
  if ('serviceWorker' in navigator && import.meta.env.PROD && !isNative()) { // dans l'APK, les fichiers sont déjà embarqués
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service worker non enregistré', e));
  }
  window.addEventListener('unhandledrejection', (e) => { toast('Erreur : ' + ((e.reason as Error)?.message ?? e.reason), 'error'); });
  await render();
})();
