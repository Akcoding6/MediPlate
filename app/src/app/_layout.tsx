import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { flush } from '../lib/cloud';
import { loadLog } from '../lib/log';
import { loadMyFoods } from '../lib/myfoods';
import { loadPortions } from '../lib/portions';
import { loadRecipes } from '../lib/recipes';
import { loadSettings } from '../lib/settings';
import { supabase } from '../lib/supabase';
import { startSync } from '../lib/sync';
import { colors } from '../lib/theme';

startSync();
// read the stored data at once, also when a screen is opened directly by a link (web reload)
void Promise.all([loadSettings(), loadLog(), loadRecipes(), loadMyFoods(), loadPortions()]);

export default function RootLayout() {
  // Refresh the sign-in token only while the app is open, and send waiting changes on return.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (!supabase) return;
      if (s === 'active') {
        supabase.auth.startAutoRefresh();
        void flush();
      } else supabase.auth.stopAutoRefresh();
    });
    return () => sub.remove();
  }, []);

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />
    </>
  );
}
