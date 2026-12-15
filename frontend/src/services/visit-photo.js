// Phone cameras take photos above the visit-photo limits of the server, so the
// browser shrinks them before upload. The server limits remain authoritative.
export const VISIT_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const VISIT_PHOTO_MAX_PIXELS = 4_000_000;
export const VISIT_PHOTO_MAX_SOURCE_BYTES = 30 * 1024 * 1024;

export const isVisitPhotoSource = file => ['image/jpeg', 'image/png'].includes(file.type)
  && file.size > 0 && file.size <= VISIT_PHOTO_MAX_SOURCE_BYTES;

export const canShrinkVisitPhoto = () => typeof globalThis.createImageBitmap === 'function';

/** Resolves to the original file when it already fits or cannot be redrawn here. */
export async function prepareVisitPhoto(file) {
  let source;
  try {
    source = await globalThis.createImageBitmap(file, { imageOrientation: 'from-image' });
    const pixels = source.width * source.height;
    if (pixels <= VISIT_PHOTO_MAX_PIXELS && file.size <= VISIT_PHOTO_MAX_BYTES) return file;
    const scale = Math.min(1, Math.sqrt(VISIT_PHOTO_MAX_PIXELS / pixels));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(source.width * scale));
    canvas.height = Math.max(1, Math.floor(source.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob?.size) return file;
    return new globalThis.File([blob], `${file.name.replace(/\.[^.]*$/, '')}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  } finally {
    source?.close?.();
  }
}
