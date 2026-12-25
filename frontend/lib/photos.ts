/**
 * Resized, never-cropped delivery URL for a profile photo.
 *
 * Uploads are stored as `/image/upload/v123/folder/file.jpg` with no transform
 * segment, at whatever size the phone produced. The transform segments are
 * therefore optional in this pattern: requiring one meant the size cap was
 * silently skipped and cards downloaded the full original.
 */
export function getPhotoUrl(url?: string | null, width = 1000): string | undefined {
  if (!url) return undefined;
  if (url.includes('res.cloudinary.com')) {
    return url.replace(/\/image\/upload\/(?:[^/]+\/)*?(v\d+\/)/, `/image/upload/q_auto,f_auto,w_${width},c_limit/$1`);
  }
  if (url.includes('images.unsplash.com')) {
    return url.replace(/&fit=crop/g, '&fit=max');
  }
  return url;
}
