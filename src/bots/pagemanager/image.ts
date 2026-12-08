// The daily post's picture, drawn on the settings page in Naha-browser's colours: the product's photo if the owner chose
// one, otherwise a clean card with the product's name and price. Nothing is uploaded anywhere to make it.
import type { QueueItem } from './types';

const GREEN = '#355241';
const SAND = '#C8AE82';
const SIZE = 1080;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The photo could not be read.'));
    img.src = src;
  });
}

/** Wraps text into lines no wider than `max`. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > max && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
}

export async function drawPostImage(item: QueueItem): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const gradient = ctx.createLinearGradient(0, 0, SIZE, SIZE);
  gradient.addColorStop(0, GREEN);
  gradient.addColorStop(1, '#1f3328');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, SIZE, SIZE);
  if (item.image?.dataUrl) {
    const photo = await loadImage(item.image.dataUrl);
    const scale = Math.max(SIZE / photo.width, SIZE / photo.height);
    const w = photo.width * scale;
    const h = photo.height * scale;
    ctx.drawImage(photo, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    const shade = ctx.createLinearGradient(0, SIZE * 0.55, 0, SIZE);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(20,35,27,0.92)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, SIZE, SIZE);
  }
  ctx.fillStyle = SAND;
  ctx.fillRect(72, SIZE - 330, 120, 8);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 84px "Noto Sans", Arial, sans-serif';
  const title = item.image?.title ?? 'Today';
  const lines = wrap(ctx, title, SIZE - 144);
  lines.forEach((l, i) => ctx.fillText(l, 72, SIZE - 250 + i * 92 - (lines.length - 1) * 46));
  ctx.fillStyle = SAND;
  ctx.font = '600 64px "Noto Sans", Arial, sans-serif';
  ctx.fillText(item.image?.price ?? '', 72, SIZE - 96);
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = '500 26px "Noto Sans", Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('Naha-browser · NahaLabs', SIZE - 56, 70);
  return canvas;
}

export async function renderPostBlob(item: QueueItem): Promise<Blob> {
  const canvas = await drawPostImage(item);
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('The picture could not be drawn.'))), 'image/png'));
}

/** Reads a photo the owner chose and shrinks it to at most 1080 px, as a JPEG data URL. */
export async function readPhoto(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.');
  if (file.size > 15_000_000) throw new Error('Choose a photo under 15 MB.');
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, SIZE / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
