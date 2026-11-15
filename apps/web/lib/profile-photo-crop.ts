export interface PhotoCrop {
  x: number;
  y: number;
  zoom: number;
}

const outputSize = 640;

async function decodeImage(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') return createImageBitmap(file, { imageOrientation: 'from-image' });
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Photo could not be decoded'));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function cropProfilePhoto(file: File, crop: PhotoCrop): Promise<File> {
  const image = await decodeImage(file);
  const width = image.width; const height = image.height;
  if (!width || !height) throw new Error('Photo could not be decoded');
  const zoom = Math.min(3, Math.max(1, crop.zoom));
  const sourceSize = Math.min(width, height) / zoom;
  const sourceX = Math.min(width - sourceSize, Math.max(0, (width - sourceSize) * Math.min(100, Math.max(0, crop.x)) / 100));
  const sourceY = Math.min(height - sourceSize, Math.max(0, (height - sourceSize) * Math.min(100, Math.max(0, crop.y)) / 100));
  const canvas = document.createElement('canvas'); canvas.width = outputSize; canvas.height = outputSize;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Photo cropping is unavailable');
  context.drawImage(image, sourceX, sourceY, sourceSize, sourceSize, 0, 0, outputSize, outputSize);
  if ('close' in image && typeof image.close === 'function') image.close();
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) :
    reject(new Error('Photo cropping failed')), 'image/jpeg', 0.9));
  const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9._-]+/g, '-') || 'profile-photo';
  return new File([blob], `${baseName}-cropped.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
}
