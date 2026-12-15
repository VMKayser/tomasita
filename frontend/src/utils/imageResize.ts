/**
 * Client-side image compression before base64 upload to AWS API Gateway / S3.
 * Keeps photos crisp for OCR and pill box verification while avoiding oversized payloads.
 */
export async function compressImageFileToDataUrl(
  file: File,
  maxDimension = 1280,
  quality = 0.85,
): Promise<string> {
  const readAsDataUrl = (): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('No se pudo leer la imagen seleccionada.'));
        }
      };
      reader.onerror = () => reject(new Error('Error leyendo el archivo de imagen.'));
      reader.readAsDataURL(file);
    });

  // Skip re-encoding very small images (<180 KB) if already standard PNG/JPEG
  if (file.size <= 180_000 && /^image\/(png|jpeg|jpg)$/i.test(file.type)) {
    return readAsDataUrl();
  }

  try {
    const rawDataUrl = await readAsDataUrl();
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Formato de imagen no compatible para compresión.'));
      el.src = rawDataUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      return rawDataUrl;
    }

    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return rawDataUrl;
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const compressed = canvas.toDataURL('image/jpeg', quality);
    return compressed.length < rawDataUrl.length ? compressed : rawDataUrl;
  } catch {
    return readAsDataUrl();
  }
}
