/**
 * Preparación de un archivo en el navegador antes de subirlo: controles
 * básicos, achicar fotos grandes (las del celular pesan varios MB y no hace
 * falta tanto para leerlas) y huella del contenido para no leer dos veces lo mismo.
 */
export const MAX_BYTES = 15 * 1024 * 1024;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif|bmp|tiff?)$/i;
const MAX_SIDE = 2400;

export class PrepareError extends Error {}

export function isImage(file: File): boolean {
  return file.type.startsWith("image/") || IMAGE_EXT.test(file.name);
}

/** Lecturas que usan IA (tardan más): PDF, fotos y capturas. */
export function usesAi(file: { name: string; type?: string }): boolean {
  return /\.pdf$/i.test(file.name) || file.type === "application/pdf" || (file.type ?? "").startsWith("image/") || IMAGE_EXT.test(file.name);
}

async function shrinkImage(file: File): Promise<File> {
  const direct = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type);
  // Chica y en un formato que se lee tal cual: no se toca.
  if (direct && file.size <= 900 * 1024) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    if (direct) return file; // no se pudo abrir acá, pero el servidor puede leerla igual
    throw new PrepareError("No se pudo abrir la foto en este formato. Sacá una captura de pantalla o elegila desde la galería.");
  }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.86));
    if (!blob || (direct && blob.size >= file.size)) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } finally {
    bitmap.close?.();
  }
}

export async function sha256Hex(file: Blob): Promise<string | null> {
  try {
    const d = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null; // sin huella: se lee igual, solo que sin caché
  }
}

export async function prepareFile(original: File): Promise<{ file: File; hash: string | null }> {
  if (original.size === 0) throw new PrepareError("El archivo está vacío. Volvé a descargarlo de tu broker.");
  const file = isImage(original) ? await shrinkImage(original) : original;
  if (file.size > MAX_BYTES) throw new PrepareError("Supera los 15 MB. Si es un PDF muy largo, subilo por partes o descargá el reporte en Excel.");
  return { file, hash: await sha256Hex(file) };
}
