import { Image as ImageIcon } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";

interface SafeImageProps {
  src: string | null;
  alt: string;
  className?: string;
  style?: CSSProperties;
  fallbackTitle?: string;
  fallbackSubtitle?: string;
  onNaturalDimensions?: (width: number, height: number) => void;
}

export function SafeImage({
  src,
  alt,
  className = "",
  style,
  fallbackTitle = "لوحة بدون صورة بعد",
  fallbackSubtitle = "ارفع صورة أو استخدم المواصفة المجمّعة لتوليدها",
  onNaturalDimensions,
}: SafeImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        style={style}
        className={`@container bg-subtle overflow-hidden ${className}`}
      >
        <div className="w-full h-full flex flex-col items-center justify-center gap-1 @[160px]:gap-2 text-muted p-1.5 @[160px]:p-6 text-center select-none">
          <ImageIcon className="w-4 h-4 @[160px]:w-7 @[160px]:h-7 opacity-60 shrink-0" strokeWidth={1.5} />
          {fallbackTitle ? (
            <p className="text-[10px] @[160px]:text-sm font-medium text-ink leading-tight truncate max-w-full">
              {fallbackTitle}
            </p>
          ) : null}
          {fallbackSubtitle ? (
            <p className="hidden @[160px]:block text-xs max-w-xs leading-relaxed">
              {fallbackSubtitle}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      style={style}
      onLoad={(e) => {
        const img = e.currentTarget;
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          onNaturalDimensions?.(img.naturalWidth, img.naturalHeight);
        }
      }}
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
