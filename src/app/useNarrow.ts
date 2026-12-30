import { useSyncExternalStore } from 'react';

/** Must match the one-column breakpoint in styles.css. */
const QUERY = '(max-width: 1099px)';

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(QUERY);
  media.addEventListener('change', onChange);
  return () => {
    media.removeEventListener('change', onChange);
  };
}

/** True while Design is one column. The page then also puts the canvas first, so Tab follows what is on screen. */
export const useNarrow = (): boolean => useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches);
