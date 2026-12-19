import { router } from 'expo-router';

// Back, or to a sensible screen when there is no history (web reload, a link opened directly).
// Only call it from a handler (not during render): the router is not ready before the first render.
export function goBack(fallback: '/today' | '/account' | '/recipes' = '/today') {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}
