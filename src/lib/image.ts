const MAX_DIMENSION = 1024;
const JPEG_QUALITY = 0.82;

/**
 * Downsizes a selected image File to max 1024px along its longest edge
 * and encodes as JPEG data URL (data:image/jpeg;base64,...).
 */
export async function downsizeImageToJpegDataUrl(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('無法讀取圖片檔案'));
      }
    };
    reader.onerror = () => reject(new Error('圖片讀取失敗'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('無法解析此圖片格式'));
    image.src = dataUrl;
  });

  const { naturalWidth: w, naturalHeight: h } = img;
  if (w <= 0 || h <= 0) {
    throw new Error('圖片尺寸異常');
  }

  let targetW = w;
  let targetH = h;
  if (w > MAX_DIMENSION || h > MAX_DIMENSION) {
    if (w >= h) {
      targetW = MAX_DIMENSION;
      targetH = Math.max(1, Math.round((h * MAX_DIMENSION) / w));
    } else {
      targetH = MAX_DIMENSION;
      targetW = Math.max(1, Math.round((w * MAX_DIMENSION) / h));
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('瀏覽器不支援圖片處理');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
}
