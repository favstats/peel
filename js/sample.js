// Draws a small layered PSD so people can try Peel without a file of their own.
import { writePsd } from '../vendor/ag-psd.js';
import { alphaBounds, makeCanvas } from './raster.js';

const W = 1500, H = 620;
const INK = '#3b1a08';

function layer(name, draw, extra = {}) {
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.lineCap = ctx.lineJoin = 'round';
  draw(ctx);
  const { left, top, right, bottom } = alphaBounds(ctx.getImageData(0, 0, W, H).data, W, H, 0);
  const cropped = makeCanvas(right - left, bottom - top);
  cropped.drawImage(canvas, -left, -top);
  return { name, canvas: cropped.canvas, left, top, ...extra };
}

function fruit(ctx) {
  ctx.beginPath();
  ctx.ellipse(0, 20, 190, 176, 0, 0, Math.PI * 2);
}

function character(name, cx, face) {
  const at = draw => ctx => { ctx.translate(cx, 330); draw(ctx); };
  return {
    name,
    opened: true,
    children: [ // bottom layer first
      layer('Leaf', at(ctx => {
        ctx.strokeStyle = '#7a4a1e'; ctx.lineWidth = 20;
        ctx.beginPath(); ctx.moveTo(0, -145); ctx.quadraticCurveTo(-4, -190, 14, -212); ctx.stroke();
        ctx.fillStyle = '#2f9e5b';
        ctx.beginPath(); ctx.moveTo(10, -172); ctx.bezierCurveTo(50, -262, 150, -250, 172, -206); ctx.bezierCurveTo(130, -150, 60, -140, 10, -172); ctx.fill();
        ctx.strokeStyle = '#1d7541'; ctx.lineWidth = 8;
        ctx.beginPath(); ctx.moveTo(28, -178); ctx.quadraticCurveTo(80, -212, 136, -206); ctx.stroke();
      })),
      layer('Tangerine', at(ctx => { ctx.fillStyle = '#ff8a1f'; fruit(ctx); ctx.fill(); })),
      layer('Shade', at(ctx => {
        ctx.fillStyle = '#f0a070';
        fruit(ctx); ctx.ellipse(-34, -14, 186, 172, 0, 0, Math.PI * 2, true); ctx.fill('evenodd');
      }), { clipping: true, blendMode: 'multiply' }),
      layer('Highlight', at(ctx => {
        ctx.fillStyle = '#ffd9a0';
        ctx.beginPath(); ctx.ellipse(-104, -72, 40, 22, -0.7, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(-146, -22, 10, 0, Math.PI * 2); ctx.fill();
      }), { clipping: true }),
      layer('Cheeks', at(ctx => {
        ctx.fillStyle = '#ff5a4a';
        for (const x of [-112, 112]) { ctx.beginPath(); ctx.ellipse(x, 62, 28, 18, 0, 0, Math.PI * 2); ctx.fill(); }
      }), { opacity: 0.7 }),
      layer('Face', at(ctx => { ctx.strokeStyle = ctx.fillStyle = INK; ctx.lineWidth = 14; face(ctx); })),
    ],
  };
}

function eye(ctx, x) {
  ctx.fillStyle = INK;
  ctx.beginPath(); ctx.ellipse(x, 14, 20, 26, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(x - 6, 4, 8, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = INK;
}

export function samplePsd() {
  const background = layer('Background', ctx => { ctx.fillStyle = '#ffe9b8'; ctx.fillRect(0, 0, W, H); });
  const children = [
    background,
    character('Shocked', 1245, ctx => {
      for (const x of [-62, 62]) {
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, 8, 34, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(x, 8, 12, 0, Math.PI * 2); ctx.fill();
      }
      ctx.beginPath(); ctx.ellipse(0, 96, 26, 36, 0, 0, Math.PI * 2); ctx.fill();
    }),
    character('Wink', 750, ctx => {
      eye(ctx, -62);
      ctx.beginPath(); ctx.moveTo(38, 20); ctx.quadraticCurveTo(62, -6, 88, 20); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-46, 66); ctx.quadraticCurveTo(0, 104, 46, 66); ctx.stroke();
      ctx.fillStyle = '#ff5a4a'; ctx.beginPath(); ctx.ellipse(22, 94, 17, 22, -0.3, 0, Math.PI * 2); ctx.fill();
    }),
    character('Happy', 255, ctx => {
      eye(ctx, -62); eye(ctx, 62);
      ctx.beginPath(); ctx.moveTo(-50, 62); ctx.quadraticCurveTo(0, 74, 50, 62); ctx.quadraticCurveTo(40, 126, 0, 126); ctx.quadraticCurveTo(-40, 126, -50, 62); ctx.fill();
      ctx.fillStyle = '#ff5a4a'; ctx.beginPath(); ctx.ellipse(0, 110, 24, 12, 0, 0, Math.PI * 2); ctx.fill();
    }),
  ];
  // No flattened preview is included, so say so. Peel then draws from the layers.
  return writePsd({
    width: W, height: H, children,
    imageResources: { versionInfo: { hasRealMergedData: false, writerName: 'Peel', readerName: 'Peel', fileVersion: 1 } },
  });
}
