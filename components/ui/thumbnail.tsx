'use client';

import { useState, type ComponentType } from 'react';
import { ImageIcon } from 'lucide-react';

import { publicAssetSrc } from '@/lib/storage/public-asset';
import { cn } from '@/lib/utils';

/** True when the attachment can be shown as a picture (by MIME type, else by file extension). */
export function isImageAttachment(url?: string | null, mimeType?: string | null): boolean {
  if (mimeType) {
    return mimeType.startsWith('image/');
  }
  if (!url) {
    return false;
  }
  return /\.(png|jpe?g|webp|gif|svg|avif)(\?.*)?$/i.test(url);
}

interface ThumbnailProps {
  src?: string | null;
  mimeType?: string | null;
  alt: string;
  /** Size and shape, e.g. "size-8 rounded-md". */
  className?: string;
  /**
   * What stands in for a missing, non-image or unloadable file: a neutral tile ("tile", keeps rows aligned)
   * or nothing at all ("none"). G-06: never the browser's broken-image icon.
   */
  fallback?: 'tile' | 'none';
  /** Icon of the neutral tile. */
  icon?: ComponentType<{ className?: string }>;
  /** The caller already knows `src` is a picture (e.g. a quote line's productImageUrl): skip the type check. */
  knownImage?: boolean;
}

export function Thumbnail({ src, mimeType, alt, className, fallback = 'tile', icon: Icon = ImageIcon, knownImage = false }: ThumbnailProps) {
  // The src that failed to load, so a new src gets a fresh try.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const showImage = Boolean(src) && (knownImage || isImageAttachment(src, mimeType)) && failedSrc !== src;

  if (!showImage && fallback === 'none') {
    return null;
  }

  return (
    <span
      data-slot="thumbnail"
      data-state={showImage ? (loadedSrc === src ? 'loaded' : 'loading') : 'placeholder'}
      className={cn(
        'relative inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border/70 bg-muted/60 text-muted-foreground',
        className
      )}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          // Client report 17 Dec 2026 (I16 follow-up): a stored catalogue image / logo is read through the app, not
          // from the bucket URL (a non-public bucket left a grey tile instead of the product photo).
          src={publicAssetSrc(src) ?? (src as string)}
          alt={alt}
          loading="lazy"
          className={cn(
            'absolute inset-0 size-full object-cover transition-opacity',
            loadedSrc === src ? 'opacity-100' : 'opacity-0'
          )}
          onLoad={() => setLoadedSrc(src as string)}
          onError={() => setFailedSrc(src as string)}
        />
      ) : (
        <Icon aria-hidden className="size-1/2 max-h-4 max-w-4 opacity-70" />
      )}
    </span>
  );
}
