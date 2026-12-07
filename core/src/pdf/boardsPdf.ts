import { Board, boardBlackQuads } from '../aruco/board';
import { PdfPage, buildPdf } from './pdf';

const A4W = 210, A4H = 297;

function scalePage(title: string, extra: string[]): PdfPage {
  const p = new PdfPage(A4W, A4H);
  p.fillGray(0); p.strokeGray(0);
  p.text(15, 275, 'Contrôle de l’échelle d’impression', 16, true);
  p.text(15, 266, title, 10);
  extra.forEach((t, i) => p.text(15, 258 - i * 5.5, t, 9));
  // carré témoin 50 mm
  p.lineWidth(0.35); p.strokeGray(0);
  p.rect(30, 160, 50, 50, 'S');
  p.text(30, 213, 'Carré témoin : 50,0 mm × 50,0 mm', 9, true);
  p.line(30, 155, 80, 155); p.line(30, 153, 30, 157); p.line(80, 153, 80, 157);
  p.text(40, 150.5, '← 50 mm →', 8);
  // règle 0–150 mm
  const x0 = 30, y0 = 110;
  p.lineWidth(0.25);
  p.line(x0, y0, x0 + 150, y0);
  for (let mm = 0; mm <= 150; mm++) {
    const len = mm % 10 === 0 ? 6 : mm % 5 === 0 ? 4 : 2.2;
    p.line(x0 + mm, y0, x0 + mm, y0 + len);
    if (mm % 10 === 0) p.text(x0 + mm - (mm >= 100 ? 2.6 : mm >= 10 ? 1.7 : 0.8), y0 + 8, String(mm / 10), 8);
  }
  p.text(x0, y0 - 6, 'Règle graduée en centimètres (traits au millimètre)', 8);
  p.text(15, 70, 'Si le carré ne mesure pas 50,0 mm : réimprimez en « Taille réelle / 100 % »', 9, true);
  p.text(15, 64, '(désactivez « Ajuster à la page »). Sinon, saisissez la valeur mesurée dans l’application',  9);
  p.text(15, 58.5, '(Réglages → Échelle d’impression) : elle corrigera automatiquement les dimensions.', 9);
  return p;
}

/** PDF A4 : page 1 = planche (échelle exacte), page 2 = contrôle d'échelle. */
/** Teinte de la zone libre (RVB 0..1) quand l'option « zone colorée » est choisie : la segmentation s'appuie dessus. */
export const ZONE_TINT: [number, number, number] = [0.35, 0.75, 0.35];

export interface PdfOptions {
  /** couleur de la zone libre (RVB 0..1) pour faciliter le détourage ; null = blanc */
  tint?: [number, number, number] | null;
}

export function makeBoardPdf(board: Board, opts: PdfOptions = {}, quads = boardBlackQuads(board)): Uint8Array {
  const page = new PdfPage(A4W, A4H);
  const cx = A4W / 2;
  let cy = A4H / 2;
  // transformation mm planche → page
  const T = (q: number[]) => q.map((v, i) => (i % 2 === 0 ? v + cx : v + cy));
  page.fillGray(0); page.strokeGray(0);
  if (opts.tint && board.kind !== 'charuco') {
    const [r, g, b] = opts.tint;
    page.fillRGB(r, g, b);
    if (board.zone.shape === 'disc') { page.circle(cx, board.kind === 'ring' ? 175 : cy, board.zone.radius, 'f'); }
    else page.rect(cx - board.zone.hx, cy - board.zone.hy, 2 * board.zone.hx, 2 * board.zone.hy, 'f');
    page.fillGray(0);
  }
  if (board.kind === 'ring') {
    cy = 175;
    page.text(15, 281, 'Planche de repères podium — Scanner 3D', 15, true);
    page.text(15, 274, 'Imprimer à 100 % (taille réelle), sur papier blanc mat. Découper le disque (trait pointillé), le coller au centre du plateau.', 8.5);
    page.text(15, 269, 'Centrer la pièce sur la croix. Garder la zone centrale libre (cercle pointillé = Ø90 mm).', 8.5);
    page.quads(quads.map(T));
    page.lineWidth(0.2); page.strokeGray(0.55); page.dash(1.5, 1.5);
    if (board.paper.shape === 'disc') page.circle(cx, cy, board.paper.radius, 'S');
    page.strokeGray(0.8); page.dash(0.8, 1.2);
    if (board.zone.shape === 'disc') page.circle(cx, cy, board.zone.radius, 'S');
    page.solid(); page.strokeGray(0); page.lineWidth(0.2);
    page.line(cx - 4, cy, cx + 4, cy); page.line(cx, cy - 4, cx, cy + 4);
    page.fillGray(0);
    const n = board.markers.length, s = board.markers[0].size;
    const R = Math.hypot(board.markers[0].cx, board.markers[0].cy);
    page.text(15, 78, `${n} repères 4×4 de ${s} mm, rayon d’anneau ${R} mm, disque Ø${(board.paper as { radius: number }).radius * 2} mm. Dictionnaire v1 propre à l’application.`, 8);
    page.text(15, 73, 'La page suivante permet de vérifier que l’impression est bien à 100 %.', 8);
  } else if (board.kind === 'a4') {
    page.quads(quads.map(T));
    page.lineWidth(0.2); page.strokeGray(0); page.line(cx - 4, cy, cx + 4, cy); page.line(cx, cy - 4, cx, cy + 4);
    page.text(10, 3.2, 'Scanner 3D — planche A4 : imprimer à 100 %. Poser la pièce au centre, à l’intérieur du cadre de repères. Page 2 : contrôle d’échelle.', 6.5);
  } else {
    page.quads(quads.map(T));
    const ch = board.charuco!;
    page.fillGray(0);
    page.text(14, 5, `Scanner 3D — planche de calibration ChArUco ${ch.cols}×${ch.rows}, case ${ch.square} mm, repère ${ch.markerSize} mm. Imprimer à 100 %, coller sur une surface RIGIDE et PLANE.`, 6.5);
  }
  const check = scalePage(board.name, board.kind === 'charuco'
    ? ['Pour la calibration : 4 cases de la planche ChArUco doivent mesurer 100,0 mm.']
    : ['Mesurez avec une règle ou un pied à coulisse.']);
  return buildPdf([page, check], `Scanner 3D — ${board.name}`);
}
