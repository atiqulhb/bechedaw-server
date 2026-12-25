import { v2 as cloudinary } from 'cloudinary';
import { env } from './env.js';
import { ApiError } from '../utils/http.js';

export function isCloudinaryConfigured(): boolean {
  return Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
}

function configure() {
  if (!isCloudinaryConfigured()) {
    throw new ApiError(
      503,
      'Image uploads are not configured on this server. Add a Cloudinary account or paste an image URL instead.',
    );
  }
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

export interface UploadResult {
  url: string;
  publicId: string;
}

export function uploadBuffer(
  buffer: Buffer,
  options: { folder: string; resourceType?: 'image' | 'raw' | 'auto'; access?: 'public' | 'private' },
): Promise<UploadResult> {
  configure();
  const resourceType = options.resourceType ?? 'image';

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: options.folder,
        resource_type: resourceType,
        type: options.access === 'private' ? 'authenticated' : 'upload',
        overwrite: false,
        unique_filename: true,
      },
      (error, result) => {
        if (error || !result) {
          reject(new ApiError(502, 'Image storage is unavailable. Please try again or paste an image URL.'));
          return;
        }
        resolve({ url: result.secure_url, publicId: result.public_id });
      },
    );
    stream.end(buffer);
  });
}

/** Builds a short-lived signed URL for a private NID/document stored in Cloudinary. */
export function privateDocumentUrl(resourceType: string, publicId: string): string | null {
  if (!isCloudinaryConfigured()) return null;
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  return cloudinary.utils.private_download_url(publicId, resourceType === 'raw' ? 'pdf' : 'jpg', {
    resource_type: resourceType,
    type: 'authenticated',
    expires_at: Math.floor(Date.now() / 1000) + 300,
  });
}
