/**
 * Rotation et rognage d'une image : le résultat est une nouvelle image, enregistrée comme un fichier.
 * L'écran, l'export HTML et le PDF montrent donc la même chose, et Ctrl+Z revient à l'original.
 */

/** Zone gardée, en fractions de l'image (0 à 1). */
export type CropBox = { x: number; y: number; width: number; height: number };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Zone de rognage valide : dans l'image, d'au moins 2 % de côté. */
export function cleanCrop(box: CropBox): CropBox {
  const x = clamp(box.x, 0, 0.98);
  const y = clamp(box.y, 0, 0.98);
  return { x, y, width: clamp(box.width, 0.02, 1 - x), height: clamp(box.height, 0.02, 1 - y) };
}

/** Rectangle source en pixels, arrondi, pour une image de `w` × `h`. */
export function cropPixels(box: CropBox, w: number, h: number) {
  const c = cleanCrop(box);
  const sx = Math.min(w - 1, Math.round(c.x * w));
  const sy = Math.min(h - 1, Math.round(c.y * h));
  return {
    sx,
    sy,
    sw: Math.max(1, Math.min(w - sx, Math.round(c.width * w))),
    sh: Math.max(1, Math.min(h - sy, Math.round(c.height * h))),
  };
}

/** Taille après un quart de tour (dans un sens ou dans l'autre). */
export const rotatedSize = (w: number, h: number) => ({ width: h, height: w });

/** Le JPEG reste en JPEG ; tout le reste devient PNG (transparence gardée). */
export const outputType = (src: string) => (/^data:image\/jpe?g[;,]/i.test(src) ? "image/jpeg" : "image/png");

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image illisible"));
    img.src = src;
  });
}

function toFile(canvas: HTMLCanvasElement, type: string, name: string): Promise<File> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new Error("image non produite"));
        const ext = blob.type === "image/jpeg" ? "jpg" : "png";
        resolve(new File([blob], `${name.replace(/\.[^./\\]+$/, "") || "image"}.${ext}`, { type: blob.type }));
      },
      type,
      0.92,
    ),
  );
}

/** Image tournée d'un quart de tour : 1 dans le sens des aiguilles d'une montre, -1 dans l'autre. */
export async function rotateImage(src: string, turn: 1 | -1, name: string): Promise<File> {
  const img = await load(src);
  const { width, height } = rotatedSize(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas indisponible");
  ctx.translate(width / 2, height / 2);
  ctx.rotate((turn * Math.PI) / 2);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  return toFile(canvas, outputType(src), name);
}

/** Image rognée à la zone donnée. */
export async function cropImage(src: string, box: CropBox, name: string): Promise<File> {
  const img = await load(src);
  const { sx, sy, sw, sh } = cropPixels(box, img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas indisponible");
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return toFile(canvas, outputType(src), name);
}
