import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { Building2 } from 'lucide-react';
import { db } from '../lib/firebase.ts';

export function BrandLogo({ compact = false, dark = false }: { compact?: boolean; dark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        width="28"
        height="28"
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="2"
          y="2"
          width="28"
          height="28"
          rx="7"
          fill={dark ? '#FFFFFF' : '#0F172A'}
        />
        <path
          d="M9.5 11.5C9.5 9.84315 10.8431 8.5 12.5 8.5H15.5C17.1569 8.5 18.5 9.84315 18.5 11.5V14.5C18.5 16.1569 17.1569 17.5 15.5 17.5H12.5C10.8431 17.5 9.5 16.1569 9.5 14.5V11.5Z"
          stroke={dark ? '#0F172A' : '#FFFFFF'}
          strokeWidth="2"
        />
        <path
          d="M13.5 17.5C13.5 15.8431 14.8431 14.5 16.5 14.5H19.5C21.1569 14.5 22.5 15.8431 22.5 17.5V20.5C22.5 22.1569 21.1569 23.5 19.5 23.5H16.5C14.8431 23.5 13.5 22.1569 13.5 20.5V17.5Z"
          stroke="#7C3AED"
          strokeWidth="2"
        />
      </svg>
      {!compact && (
        <span
          className={`font-display font-bold tracking-tight text-lg ${
            dark ? 'text-white' : 'text-[#0F172A]'
          }`}
        >
          BIZCONNECT <span className="text-[#5B21B6]">AI</span>
        </span>
      )}
    </span>
  );
}

function base64ToBlobUrl(base64Data: string, mimeType: string): string {
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'image/webp' });
  return URL.createObjectURL(blob);
}

export function SafeImage({
  src,
  alt,
  className = '',
  fallbackTitle,
  onLoadError,
  onLoadSuccess,
}: {
  src?: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  onLoadError?: () => void;
  onLoadSuccess?: () => void;
}) {
  const [resolvedSrc, setResolvedSrc] = useState<string | undefined>(src);
  const [failed, setFailed] = useState(false);
  const [triedSdkFallback, setTriedSdkFallback] = useState(false);

  useEffect(() => {
    setResolvedSrc(src);
    setFailed(false);
    setTriedSdkFallback(false);
  }, [src]);

  useEffect(() => {
    return () => {
      if (resolvedSrc && resolvedSrc.startsWith('blob:')) {
        URL.revokeObjectURL(resolvedSrc);
      }
    };
  }, [resolvedSrc]);

  const handleImgError = async () => {
    if (src && src.startsWith('/api/media/') && !triedSdkFallback) {
      setTriedSdkFallback(true);
      const mediaId = src.slice('/api/media/'.length).split('?')[0];
      if (mediaId) {
        try {
          const snap = await getDoc(doc(db, 'media_assets', mediaId));
          if (snap.exists()) {
            const data = snap.data() as { base64Data?: string; mimeType?: string; isActive?: boolean };
            if (data.isActive !== false && data.base64Data) {
              const blobUrl = base64ToBlobUrl(data.base64Data, data.mimeType || 'image/webp');
              setResolvedSrc(blobUrl);
              setFailed(false);
              return;
            }
          }
        } catch {
          // Fall through to placeholder
        }
      }
    }
    setFailed(true);
    if (onLoadError) onLoadError();
  };

  if (!resolvedSrc || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-slate-100 via-slate-50 to-indigo-50 text-slate-500 p-4 text-center ${className}`}
        role="img"
        aria-label={alt}
      >
        <Building2 className="w-7 h-7 text-[#1E1B4B]/50 mb-1.5" />
        <span className="text-xs font-medium text-slate-600 line-clamp-2 max-w-[180px]">
          {fallbackTitle || alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onLoad={() => {
        if (onLoadSuccess) onLoadSuccess();
      }}
      onError={() => {
        void handleImgError();
      }}
      className={className}
    />
  );
}
