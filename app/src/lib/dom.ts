import { isNative, nativeShareFile } from './native';
/** Petit utilitaire DOM (sans framework). */
type Child = Node | string | number | null | undefined | false | Child[];
type Props = Record<string, unknown> & { class?: string; style?: Partial<CSSStyleDeclaration> | string; on?: Record<string, (e: Event) => void> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'style') { if (typeof v === 'string') el.setAttribute('style', v); else Object.assign(el.style, v); }
      else if (k === 'on') for (const [ev, fn] of Object.entries(v as Record<string, EventListener>)) el.addEventListener(ev, fn);
      else if (k in el && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}
function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}
export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T | null;
export function clear(el: Element) { while (el.firstChild) el.removeChild(el.firstChild); }

export function button(label: string, onClick: (e: Event) => void, cls = '', attrs: Props = {}) {
  return h('button', { class: 'btn ' + cls, type: 'button', on: { click: onClick }, ...attrs }, label);
}

/** Notification brève. */
export function toast(msg: string, kind: 'info' | 'ok' | 'error' = 'info', ms = 3500) {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts', 'aria-live': 'polite' }); document.body.appendChild(box); }
  const t = h('div', { class: 'toast ' + kind, role: kind === 'error' ? 'alert' : 'status' }, msg);
  box.appendChild(t);
  setTimeout(() => t.remove(), kind === 'error' ? Math.max(ms, 7000) : ms);
}

export function modal(title: string, body: Node | string, actions: { label: string; cls?: string; value: string }[]): Promise<string> {
  return new Promise((resolve) => {
    const close = (v: string) => { ov.remove(); resolve(v); };
    const ov = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'dialog' }, h('h3', null, title), h('div', { class: 'dialog-body' }, body),
        h('div', { class: 'dialog-actions' }, actions.map((a) => button(a.label, () => close(a.value), a.cls ?? '')))));
    document.body.appendChild(ov);
  });
}
export const confirmDialog = async (title: string, msg: string, ok = 'Confirmer', cancel = 'Annuler') =>
  (await modal(title, msg, [{ label: cancel, value: 'no', cls: 'ghost' }, { label: ok, value: 'yes', cls: 'primary' }])) === 'yes';
export async function promptDialog(title: string, label: string, value = ''): Promise<string | null> {
  const input = h('input', { type: 'text', value, class: 'input', 'aria-label': label });
  const p = modal(title, h('div', null, h('p', null, label), input), [{ label: 'Annuler', value: 'no', cls: 'ghost' }, { label: 'OK', value: 'yes', cls: 'primary' }]);
  setTimeout(() => input.focus(), 50);
  return (await p) === 'yes' ? input.value : null;
}

export function fmt(n: number, d = 2) { return Number.isFinite(n) ? n.toFixed(d).replace('.', ',') : '—'; }
export function download(name: string, data: Uint8Array | Blob | string, type = 'application/octet-stream') {
  if (isNative()) { nativeShareFile(name, data instanceof Blob ? data : new Blob([data as BlobPart], { type })).then(() => toast(`${name} : feuille de partage ouverte`, 'ok'), (e) => toast('Enregistrement impossible : ' + (e as Error).message, 'error')); return; }
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data as BlobPart], { type }));
  const a = h('a', { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
/** Partage natif (feuille de partage du téléphone) si disponible, sinon téléchargement. */
export async function shareOrDownload(name: string, data: Uint8Array | Blob, type = 'application/octet-stream'): Promise<'partagé' | 'téléchargé'> {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type });
  if (isNative()) { await nativeShareFile(name, blob); return 'partagé'; }
  const file = new File([blob], name, { type });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare && nav.canShare({ files: [file] }) && typeof navigator.share === 'function') {
    try { await navigator.share({ files: [file], title: name }); return 'partagé'; } catch (e) { if ((e as Error).name === 'AbortError') return 'partagé'; }
  }
  download(name, blob, type);
  return 'téléchargé';
}
export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const inp = h('input', { type: 'file', accept, multiple, style: 'display:none' }) as HTMLInputElement;
    inp.addEventListener('change', () => { resolve(Array.from(inp.files ?? [])); inp.remove(); });
    inp.addEventListener('cancel', () => { resolve([]); inp.remove(); });
    document.body.appendChild(inp); inp.click();
  });
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function progressBar() {
  const bar = h('div', { class: 'bar-fill' });
  const label = h('div', { class: 'bar-label' }, '');
  const el = h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 }, bar, label);
  return { el, set(frac: number, text?: string) { bar.style.width = `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%`; el.setAttribute('aria-valuenow', String(Math.round(frac * 100))); if (text !== undefined) label.textContent = text; } };
}
