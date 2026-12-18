// Browser-only: shrink a phone photo before it leaves the device.

async function draw(file, maxSide) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas;
}

/**
 * A 12 MP phone photo is 3–6 MB. ~1600px on the long side is plenty for the
 * AI to read a log sheet or meter display, and keeps the upload around
 * 200–500 KB. The tiny thumbnail is what the conversation history keeps
 * (in localStorage), so the full photo is never stored in the browser.
 * @returns {Promise<{mediaType: 'image/jpeg', data: string, thumb: string}>}
 */
export async function prepareImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('That file is not an image.');
  let full, small;
  try {
    full = await draw(file, 1600);
    small = await draw(file, 360);
  } catch {
    throw new Error("Couldn't open that image. Try a JPEG or PNG photo.");
  }
  const dataUrl = full.toDataURL('image/jpeg', 0.85);
  return {
    mediaType: 'image/jpeg',
    data: dataUrl.slice(dataUrl.indexOf(',') + 1),
    thumb: small.toDataURL('image/jpeg', 0.7),
  };
}
