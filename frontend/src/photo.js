const MAX_SIDE = 800;

// Shrinks a chosen photo and converts it to JPEG, so pages stay fast and the
// location a phone stores inside a photo is never uploaded.
// Returns the file to send and an address for previewing it.
export async function preparePhoto(file) {
  let image;
  try { image = await createImageBitmap(file); }
  catch { throw new Error('This file could not be read as a photo. Choose a JPEG, PNG or WebP image.'); }
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff'; // JPEG has no transparency.
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) throw new Error('This photo could not be prepared. Try a smaller one.');
  return { blob, preview: canvas.toDataURL('image/jpeg', 0.85) };
}

// The address changes with the photo, so browsers can keep each version.
export const photoUrl = product => product?.photo_updated_at ? `/api/products/${product.id}/photo?v=${Date.parse(product.photo_updated_at)}` : null;
