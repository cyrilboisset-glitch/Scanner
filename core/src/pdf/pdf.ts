/** Écrivain PDF vectoriel minimal (polices standard Helvetica, WinAnsi). Unités : mm, origine en bas à gauche, Y vers le haut. */
const PT = 72 / 25.4;
const f = (v: number) => (Math.round(v * 1000) / 1000).toString();

function winAnsi(s: string): number[] {
  const map: Record<string, number> = { '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94, '–': 0x96, '—': 0x97, '…': 0x85, '€': 0x80, '•': 0x95, 'Ø': 0xd8, '×': 0xd7, '°': 0xb0, '±': 0xb1, 'µ': 0xb5 };
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (map[ch] !== undefined) out.push(map[ch]);
    else if (c < 256) out.push(c);
    else out.push(0x3f);
  }
  return out;
}
const esc = (bytes: number[]) => bytes.map((b) => (b === 0x28 || b === 0x29 || b === 0x5c ? [0x5c, b] : [b])).flat();

export class PdfPage {
  ops: number[][] = [];
  constructor(public widthMm: number, public heightMm: number) {}
  private raw(s: string) { this.ops.push(Array.from(new TextEncoder().encode(s + '\n'))); }
  fillGray(g: number) { this.raw(`${f(g)} g`); }
  fillRGB(r: number, g: number, b: number) { this.raw(`${f(r)} ${f(g)} ${f(b)} rg`); }
  strokeGray(g: number) { this.raw(`${f(g)} G`); }
  lineWidth(mm: number) { this.raw(`${f(mm * PT)} w`); }
  dash(on: number, off: number) { this.raw(`[${f(on * PT)} ${f(off * PT)}] 0 d`); }
  solid() { this.raw('[] 0 d'); }
  rect(x: number, y: number, w: number, h: number, mode: 'f' | 'S' | 'B' = 'f') { this.raw(`${f(x * PT)} ${f(y * PT)} ${f(w * PT)} ${f(h * PT)} re ${mode}`); }
  /** plusieurs rectangles remplis en un seul tracé */
  rects(list: { x: number; y: number; w: number; h: number }[]) {
    this.raw(list.map((r) => `${f(r.x * PT)} ${f(r.y * PT)} ${f(r.w * PT)} ${f(r.h * PT)} re`).join(' ') + ' f');
  }
  line(x1: number, y1: number, x2: number, y2: number) { this.raw(`${f(x1 * PT)} ${f(y1 * PT)} m ${f(x2 * PT)} ${f(y2 * PT)} l S`); }
  circle(cx: number, cy: number, r: number, mode: 'f' | 'S' = 'S') {
    const k = 0.5522847498 * r, x = cx, y = cy;
    const P = (a: number, b: number) => `${f(a * PT)} ${f(b * PT)}`;
    this.raw(`${P(x + r, y)} m ${P(x + r, y + k)} ${P(x + k, y + r)} ${P(x, y + r)} c ${P(x - k, y + r)} ${P(x - r, y + k)} ${P(x - r, y)} c ` +
      `${P(x - r, y - k)} ${P(x - k, y - r)} ${P(x, y - r)} c ${P(x + k, y - r)} ${P(x + r, y - k)} ${P(x + r, y)} c ${mode}`);
  }
  /** Plusieurs quadrilatères pleins en un seul tracé (coins en mm, 8 nombres chacun). */
  quads(list: number[][]) {
    const P = (x: number, y: number) => `${f(x * PT)} ${f(y * PT)}`;
    this.raw(list.map((q) => `${P(q[0], q[1])} m ${P(q[2], q[3])} l ${P(q[4], q[5])} l ${P(q[6], q[7])} l h`).join(' ') + ' f');
  }
  /** Quadrilatère rempli (coins en mm). */
  polygon(pts: number[]) {
    let s = `${f(pts[0] * PT)} ${f(pts[1] * PT)} m `;
    for (let i = 1; i < pts.length / 2; i++) s += `${f(pts[2 * i] * PT)} ${f(pts[2 * i + 1] * PT)} l `;
    this.raw(s + 'h f');
  }
  text(x: number, y: number, str: string, sizePt = 10, bold = false) {
    this.ops.push([...new TextEncoder().encode(`BT /${bold ? 'F2' : 'F1'} ${f(sizePt)} Tf ${f(x * PT)} ${f(y * PT)} Td (`), ...esc(winAnsi(str)), ...new TextEncoder().encode(') Tj ET\n')]);
  }
  content(): Uint8Array { return Uint8Array.from(this.ops.flat()); }
}

export function buildPdf(pages: PdfPage[], title = 'Scanner 3D'): Uint8Array {
  const chunks: number[] = [];
  const offsets: number[] = [];
  const enc = new TextEncoder();
  const push = (s: string | Uint8Array | number[]) => { const b = typeof s === 'string' ? enc.encode(s) : s; for (let i = 0; i < b.length; i++) chunks.push(b[i]); };
  const obj = (n: number, body: string | (() => void)) => { offsets[n] = chunks.length; push(`${n} 0 obj\n`); if (typeof body === 'string') push(body); else body(); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const nPages = pages.length;
  // 1 catalogue, 2 pages, 3 police F1, 4 police F2, 5 info, puis (page, contenu) par page
  obj(1, '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None /FitWindow true >> >>');
  obj(2, `<< /Type /Pages /Count ${nPages} /Kids [${pages.map((_, i) => `${6 + 2 * i} 0 R`).join(' ')}] >>`);
  obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  obj(5, `<< /Title (${String.fromCharCode(...esc(winAnsi(title)))}) /Creator (Scanner 3D) >>`);
  pages.forEach((p, i) => {
    obj(6 + 2 * i, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(p.widthMm * PT)} ${f(p.heightMm * PT)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + 2 * i} 0 R >>`);
    const c = p.content();
    obj(7 + 2 * i, () => { push(`<< /Length ${c.length} >>\nstream\n`); push(c); push('\nendstream'); });
  });
  const xref = chunks.length;
  const total = 6 + 2 * nPages;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let n = 1; n < total; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Uint8Array.from(chunks);
}
