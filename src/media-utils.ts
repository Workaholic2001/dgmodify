const SAFE_RASTER_DATA_URI_RE =
  /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

export function isSafeImageOrDataUrl(url: string): boolean {
  const trimmed = String(url ?? '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:')) {
    return SAFE_RASTER_DATA_URI_RE.test(trimmed);
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('./')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeExternalVideoUrl(url: string): boolean {
  const trimmed = String(url ?? '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') || trimmed.startsWith('./')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export interface ParsedVideoInfo {
  kind: 'youtube' | 'vimeo' | 'gdrive' | 'direct' | 'link';
  embedUrl: string;
  thumbnailUrl: string;
  watchUrl: string;
  label: string;
  isShort?: boolean;
}

export function parseVideoEmbed(rawUrl: string): ParsedVideoInfo | null {
  const url = String(rawUrl ?? '').trim();
  if (!isSafeExternalVideoUrl(url)) return null;

  // Direct local or remote video file
  if (/\.(mp4|webm|mov|m4v|ogv)(\?.*|#.*)?$/i.test(url)) {
    return {
      kind: 'direct',
      embedUrl: url,
      thumbnailUrl: '',
      watchUrl: url,
      label: 'Video',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(url, window.location.origin);
  } catch {
    return null;
  }

  const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
  const path = parsed.pathname;

  // YouTube (watch, shorts, youtu.be, embed)
  let ytId = '';
  let isShort = false;
  if (host === 'youtu.be') {
    ytId = path.split('/').filter(Boolean)[0] || '';
  } else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
    if (path === '/watch') {
      ytId = parsed.searchParams.get('v') || '';
    } else if (path.startsWith('/shorts/')) {
      ytId = path.split('/')[2] || '';
      isShort = true;
    } else if (path.startsWith('/embed/')) {
      ytId = path.split('/')[2] || '';
    }
  }

  if (ytId && /^[a-zA-Z0-9_-]{6,20}$/.test(ytId)) {
    return {
      kind: 'youtube',
      embedUrl: `https://www.youtube.com/embed/${ytId}?rel=0&modestbranding=1`,
      thumbnailUrl: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      watchUrl: url,
      label: isShort ? 'YouTube Shorts' : 'YouTube',
      isShort,
    };
  }

  // Vimeo
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const match = path.match(/\/(?:video\/)?(\d{5,15})/);
    if (match && match[1]) {
      return {
        kind: 'vimeo',
        embedUrl: `https://player.vimeo.com/video/${match[1]}`,
        thumbnailUrl: '',
        watchUrl: url,
        label: 'Vimeo',
      };
    }
  }

  // Google Drive shared video
  if (host === 'drive.google.com') {
    const fileMatch = path.match(/\/file\/d\/([a-zA-Z0-9_-]{10,80})/);
    const driveId = fileMatch?.[1] || parsed.searchParams.get('id') || '';
    if (driveId && /^[a-zA-Z0-9_-]{10,80}$/.test(driveId)) {
      return {
        kind: 'gdrive',
        embedUrl: `https://drive.google.com/file/d/${driveId}/preview`,
        thumbnailUrl: `https://drive.google.com/thumbnail?id=${driveId}&sz=w800`,
        watchUrl: url,
        label: 'Google Drive',
      };
    }
  }

  return {
    kind: 'link',
    embedUrl: '',
    thumbnailUrl: '',
    watchUrl: url,
    label: 'External Video',
  };
}

export function getMediaPreviewThumbnail(item: {
  mediaType: 'photo' | 'video';
  mediaUrl: string;
  thumbnailUrl?: string;
}): string {
  if (item.mediaType === 'photo') {
    return isSafeImageOrDataUrl(item.mediaUrl) ? item.mediaUrl : '';
  }
  if (item.thumbnailUrl && isSafeImageOrDataUrl(item.thumbnailUrl)) {
    return item.thumbnailUrl;
  }
  const parsed = parseVideoEmbed(item.mediaUrl);
  if (parsed?.thumbnailUrl && isSafeImageOrDataUrl(parsed.thumbnailUrl)) {
    return parsed.thumbnailUrl;
  }
  return '';
}

export function formatMediaSummary(photoCount: number, videoCount: number): string {
  const parts: string[] = [];
  if (photoCount > 0) parts.push(`${photoCount} ${photoCount === 1 ? 'Photo' : 'Photos'}`);
  if (videoCount > 0) parts.push(`${videoCount} ${videoCount === 1 ? 'Video' : 'Videos'}`);
  return parts.join(' · ');
}

/**
 * Compresses a browser-selected image file into a raster WebP or JPEG data URI
 * guaranteed to fit comfortably inside Firestore's 1 MB document limit.
 */
export function compressImageFileToDataUrl(
  file: File,
  maxDimension = 1280,
  maxChars = 320000
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type || !file.type.startsWith('image/')) {
      reject(new Error('Please choose a valid image file (JPG, PNG, or WebP).'));
      return;
    }
    if (file.type === 'image/svg+xml') {
      reject(new Error('SVG uploads are not supported here. Please upload PNG, JPG, or WebP.'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        URL.revokeObjectURL(objectUrl);

        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (!width || !height) {
          reject(new Error('Could not read image dimensions.'));
          return;
        }

        if (width > maxDimension || height > maxDimension) {
          const scale = maxDimension / Math.max(width, height);
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
        }

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas compression is unavailable in this browser.'));
          return;
        }

        // Detect WebP encoding support once
        canvas.width = 2;
        canvas.height = 2;
        const supportsWebp = canvas.toDataURL('image/webp').startsWith('data:image/webp');
        const mimeType = supportsWebp ? 'image/webp' : 'image/jpeg';

        let currentW = width;
        let currentH = height;

        for (let attempt = 0; attempt < 4; attempt++) {
          canvas.width = currentW;
          canvas.height = currentH;
          ctx.clearRect(0, 0, currentW, currentH);
          if (mimeType === 'image/jpeg') {
            ctx.fillStyle = '#09090b';
            ctx.fillRect(0, 0, currentW, currentH);
          }
          ctx.drawImage(img, 0, 0, currentW, currentH);

          const qualities = [0.84, 0.74, 0.64, 0.54, 0.44];
          for (const q of qualities) {
            const dataUrl = canvas.toDataURL(mimeType, q);
            if (dataUrl.length <= maxChars && SAFE_RASTER_DATA_URI_RE.test(dataUrl)) {
              resolve(dataUrl);
              return;
            }
          }

          // Downscale dimensions and retry
          currentW = Math.max(320, Math.round(currentW * 0.76));
          currentH = Math.max(320, Math.round(currentH * 0.76));
        }

        reject(new Error('Image is still too large after compression. Try a smaller photo.'));
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Failed to process image.'));
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode this image file. Try a standard JPG, PNG, or WebP.'));
    };

    img.src = objectUrl;
  });
}
