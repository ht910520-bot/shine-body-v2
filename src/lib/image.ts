const MAX_DIMENSION = 1024;
const JPEG_QUALITY = 0.82;
export const IMAGE_READ_ERROR_MESSAGE =
  '無法讀取這張照片，請改用 JPEG／改從相簿重新選擇';

export function isHeicLikeFile(file: Blob & { name?: string }): boolean {
  const mime = (file.type || '').toLowerCase();
  if (
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    mime === 'image/heic-sequence' ||
    mime === 'image/heif-sequence'
  ) {
    return true;
  }
  const name = typeof file.name === 'string' ? file.name.toLowerCase() : '';
  return name.endsWith('.heic') || name.endsWith('.heif');
}

function computeTargetDimensions(
  w: number,
  h: number,
  maxDimension = MAX_DIMENSION,
): { targetW: number; targetH: number } {
  if (w <= 0 || h <= 0) {
    throw new Error('圖片尺寸異常');
  }
  let targetW = w;
  let targetH = h;
  if (w > maxDimension || h > maxDimension) {
    if (w >= h) {
      targetW = maxDimension;
      targetH = Math.max(1, Math.round((h * maxDimension) / w));
    } else {
      targetH = maxDimension;
      targetW = Math.max(1, Math.round((w * maxDimension) / h));
    }
  }
  return { targetW, targetH };
}

function drawToJpegDataUrl(source: CanvasImageSource, width: number, height: number): string {
  const { targetW, targetH } = computeTargetDimensions(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('瀏覽器不支援圖片處理');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(source, 0, 0, targetW, targetH);

  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  if (!dataUrl || !dataUrl.startsWith('data:image/jpeg;base64,')) {
    throw new Error(IMAGE_READ_ERROR_MESSAGE);
  }
  return dataUrl;
}

async function decodeViaImageBitmap(blob: Blob): Promise<string> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error('createImageBitmap unavailable');
  }
  const bitmap = await createImageBitmap(blob);
  try {
    return drawToJpegDataUrl(bitmap, bitmap.width, bitmap.height);
  } finally {
    if (typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }
}

async function decodeViaObjectUrl(blob: Blob): Promise<string> {
  if (
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof Image === 'undefined'
  ) {
    throw new Error('Image element decoding unavailable');
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('無法解析此圖片格式'));
      image.src = objectUrl;
    });
    return drawToJpegDataUrl(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
  } finally {
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

async function decodeBlobToJpegDataUrl(blob: Blob): Promise<string> {
  try {
    return await decodeViaImageBitmap(blob);
  } catch {
    return await decodeViaObjectUrl(blob);
  }
}

/**
 * Downsizes a selected image File/Blob to max 1024px along its longest edge
 * and encodes as a JPEG data URL (data:image/jpeg;base64,...).
 * Supports iPhone HEIC/HEIF via native decode first, then heic-to fallback.
 */
export async function downsizeImageToJpegDataUrl(file: Blob & { name?: string }): Promise<string> {
  try {
    return await decodeBlobToJpegDataUrl(file);
  } catch {
    if (isHeicLikeFile(file)) {
      try {
        const { heicTo } = await import('heic-to/csp');
        const convertedBlob = await heicTo({
          blob: file,
          type: 'image/jpeg',
          quality: JPEG_QUALITY,
        });
        return await decodeBlobToJpegDataUrl(convertedBlob);
      } catch {
        throw new Error(IMAGE_READ_ERROR_MESSAGE);
      }
    }
    throw new Error(IMAGE_READ_ERROR_MESSAGE);
  }
}
