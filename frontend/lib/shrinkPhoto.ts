// Phone photos are several MB. Making them smaller here, before they are sent, makes the upload
// quicker and keeps big ones under the server's 8 MB limit.
const LONGEST_SIDE = 1600; // cards ask for at most 1000 wide
const SMALL_ENOUGH = 400 * 1024;

function draw(img: ImageBitmap, longest: number): HTMLCanvasElement {
  const scale = Math.min(1, longest / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.fillStyle = '#fff'; // JPEG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// The photo to send, and a small preview to show meanwhile (a data: URL, which the site's security policy
// allows; blob: is not). A photo this browser can't read is sent as it is, with no preview.
export async function shrinkPhoto(file: File): Promise<{ file: File; preview: string | null }> {
  let img: ImageBitmap | null = null;
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' }); // keeps sideways phone photos upright
    const preview = draw(img, 240).toDataURL('image/jpeg', 0.8);
    const sendable = /^image\/(jpeg|png|webp)$/.test(file.type);
    if (sendable && file.size <= SMALL_ENOUGH) return { file, preview };
    const canvas = draw(img, LONGEST_SIDE);
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.85));
    if (!blob || (sendable && blob.size >= file.size)) return { file, preview };
    return { file: new File([blob], 'photo.jpg', { type: 'image/jpeg' }), preview };
  } catch {
    return { file, preview: null };
  } finally {
    img?.close();
  }
}
