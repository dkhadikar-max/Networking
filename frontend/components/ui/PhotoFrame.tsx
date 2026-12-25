/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getPhotoUrl } from '@/lib/photos';

// A photo fills the frame edge to edge while that hides no more than this
// share of it (a square headshot still fills a portrait card). Past that (a landscape shot in a portrait card) the whole photo
// is shown over a blurred copy of itself instead of cutting people off.
const MAX_CROP = 0.4;

type FramedPhotoProps = {
  src: string;
  alt: string;
  width?: number;
  onError?: () => void;
};

/** One photo, framed for whatever box it is in. The parent must be positioned. */
export function FramedPhoto({ src, alt, width, onError }: FramedPhotoProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [showWhole, setShowWhole] = useState(false);
  // If the resized version can't be served, show the original instead.
  const [useOriginal, setUseOriginal] = useState(false);
  const resized = getPhotoUrl(src, width);
  const url = useOriginal ? src : resized;

  useEffect(() => {
    const box = boxRef.current;
    const img = imgRef.current;
    if (!box || !img) return;
    const measure = () => {
      if (!img.naturalWidth || !img.naturalHeight || !box.clientWidth || !box.clientHeight) return;
      const photo = img.naturalWidth / img.naturalHeight;
      const frame = box.clientWidth / box.clientHeight;
      setShowWhole(1 - Math.min(photo / frame, frame / photo) > MAX_CROP);
    };
    measure();
    img.addEventListener('load', measure);
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => {
      img.removeEventListener('load', measure);
      observer.disconnect();
    };
  }, [url]);

  return (
    <div ref={boxRef} className="absolute inset-0 overflow-hidden">
      {showWhole && (
        <img src={url} alt="" aria-hidden="true" draggable={false} className="absolute inset-0 w-full h-full object-cover scale-125 blur-2xl brightness-75" />
      )}
      {/* 25% from the top: when a tall photo does lose some height, it comes
          off the bottom rather than the head. */}
      <img
        ref={imgRef}
        src={url}
        alt={alt}
        draggable={false}
        decoding="async"
        onError={() => { if (!useOriginal && resized !== src) setUseOriginal(true); else onError?.(); }}
        className={`absolute inset-0 w-full h-full select-none ${showWhole ? 'object-contain' : 'object-cover'}`}
        style={{ objectPosition: showWhole ? 'center' : 'center 25%' }}
      />
    </div>
  );
}

type PhotoFrameProps = {
  photos: string[];
  name: string;
  /** Sits over the bottom of the photo, on a dark gradient. */
  children?: ReactNode;
  badge?: ReactNode;
};

/** The photo card shared by Discover and Profile: tap left/right for more photos. */
export default function PhotoFrame({ photos, name, children, badge }: PhotoFrameProps) {
  const [idx, setIdx] = useState(0);
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const initials = name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const current = photos[idx];

  return (
    <div className="absolute inset-0 overflow-hidden bg-gradient-to-br from-[#157A6E] to-[#0B4F47]">
      {(!current || failed[current]) && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-7xl font-extrabold text-white/80">{initials}</span>
        </div>
      )}

      {/* The neighbours stay mounted (invisible) so a tap shows a photo that
          is already downloaded. */}
      {photos.map((src, i) => Math.abs(i - idx) <= 1 && !failed[src] && (
        <div key={src} className="absolute inset-0" style={{ opacity: i === idx ? 1 : 0 }} aria-hidden={i !== idx}>
          <FramedPhoto src={src} alt={name} onError={() => setFailed(prev => ({ ...prev, [src]: true }))} />
        </div>
      ))}

      {photos.length > 1 && (
        <>
          {/* Real buttons: the only way to reach the other photos, so they
              must work for keyboard and screen-reader users too. */}
          <button
            type="button"
            onClick={() => setIdx(i => Math.max(0, i - 1))}
            aria-label={`Previous photo (${idx + 1} of ${photos.length})`}
            disabled={idx === 0}
            className="absolute left-0 top-0 w-1/2 h-full z-10 cursor-pointer border-0 bg-transparent p-0 m-0 disabled:cursor-default"
          />
          <button
            type="button"
            onClick={() => setIdx(i => Math.min(photos.length - 1, i + 1))}
            aria-label={`Next photo (${idx + 1} of ${photos.length})`}
            disabled={idx === photos.length - 1}
            className="absolute right-0 top-0 w-1/2 h-full z-10 cursor-pointer border-0 bg-transparent p-0 m-0 disabled:cursor-default"
          />
          <div className="absolute top-3 inset-x-4 flex gap-1.5 z-20 pointer-events-none">
            {photos.map((src, i) => (
              <div key={src} className="flex-1 h-1 rounded-full bg-white shadow-sm" style={{ opacity: i === idx ? 1 : 0.45 }} />
            ))}
          </div>
        </>
      )}

      {badge && <div className="absolute top-7 right-4 z-20 pointer-events-none">{badge}</div>}

      {children && (
        <div className="absolute inset-x-0 bottom-0 z-20 px-5 pb-5 pt-20 pointer-events-none bg-gradient-to-t from-black/80 via-black/45 to-transparent text-white">
          {children}
        </div>
      )}
    </div>
  );
}
