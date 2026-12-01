import { useEffect, useState } from 'react';
import { PawPrint } from 'lucide-react';
import { serviceVisual } from '../../../utils/service-visuals.js';

export function ServiceThumbnail({
  service,
  width = 720,
  height = 450,
  eager = true,
  className = ''
}) {
  const visual = serviceVisual(service);
  const [failed, setFailed] = useState(false);
  const fallbackSrc = service.code === 'ear-eye-cleaning' ? '/assets/services/ear-care.jpg' : null;
  const [useFallback, setUseFallback] = useState(false);

  useEffect(() => {
    setFailed(false);
    setUseFallback(false);
  }, [visual?.src]);

  if (!visual?.src || failed) {
    return (
      <div className={`pwc-svc-thumb-fallback ${className}`}>
        <PawPrint size={24} aria-hidden="true" />
        <span className="pwc-visually-hidden">
          {visual?.alt || service?.name || 'Ảnh minh họa dịch vụ'}
        </span>
      </div>
    );
  }

  return (
    <img
      className={className}
      src={useFallback ? fallbackSrc : visual.src}
      alt={visual.alt}
      width={width}
      height={height}
      loading={eager ? 'eager' : 'lazy'}
      decoding={eager ? 'sync' : 'async'}
      style={visual.position ? { objectPosition: visual.position } : undefined}
      onError={() => {
        if (fallbackSrc && !useFallback) setUseFallback(true);
        else setFailed(true);
      }}
    />
  );
}
