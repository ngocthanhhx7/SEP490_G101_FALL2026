import { useCallback, useEffect, useRef, useState } from 'react';
import { canShrinkVisitPhoto, isVisitPhotoSource, prepareVisitPhoto, VISIT_PHOTO_MAX_BYTES } from '../services/visit-photo.js';

/** Prepares a chosen visit photo. A newer choice, a cancel or unmounting drops an older result. */
export function useVisitPhotoPick() {
  const turn = useRef(0);
  const [preparing, setPreparing] = useState(false);
  const cancel = useCallback(() => {
    turn.current += 1;
    setPreparing(false);
  }, []);
  useEffect(() => () => { turn.current += 1; }, []);

  const pick = useCallback((selected, onReady, onReject) => {
    const mine = ++turn.current;
    setPreparing(false);
    if (!selected) return onReady(null);
    if (!isVisitPhotoSource(selected)) return onReject();
    const finish = photo => {
      if (mine !== turn.current) return;
      setPreparing(false);
      if (photo.size > VISIT_PHOTO_MAX_BYTES) onReject();
      else onReady(photo);
    };
    if (!canShrinkVisitPhoto()) return finish(selected);
    setPreparing(true);
    prepareVisitPhoto(selected).then(finish);
  }, []);

  return { preparing, pick, cancel };
}
