import { BarcodeScanningResult, CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { productCache } from '../lib/log';
import { myFoodByBarcode, preferMine } from '../lib/myfoods';
import { getByBarcode, normalizeBarcode } from '../lib/openfoodfacts';
import { colors, radius } from '../lib/theme';

export default function Scan() {
  const { meal, mode } = useLocalSearchParams<{ meal?: string; mode?: string }>();
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const busy = useRef(false);
  // false once the scanner is closed, so a lookup that finishes later does not open the product
  const active = useRef(true);
  const [status, setStatus] = useState<'scanning' | 'looking' | 'notfound' | 'error'>('scanning');
  const [code, setCode] = useState('');

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  // back from Settings: check the camera permission again
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') getPermission().catch(() => {});
    });
    return () => sub.remove();
  }, [getPermission]);

  async function onScan(r: BarcodeScanningResult) {
    if (busy.current) return;
    busy.current = true;
    // 12-digit UPC-A codes are stored with a leading 0 (13 digits) by Open Food Facts and in corrections
    const scanned = normalizeBarcode(r.data);
    setCode(scanned);
    setStatus('looking');
    try {
      const mine = await myFoodByBarcode(scanned);
      const found = mine ? null : await getByBarcode(scanned);
      // the user's own (corrected) version also wins when Open Food Facts returns another form of the code
      const p = mine ?? (found ? preferMine(found) : null);
      if (!active.current) return;
      if (!p) {
        setStatus('notfound');
        return;
      }
      productCache.set(p.barcode, p);
      router.replace({ pathname: '/product', params: { barcode: p.barcode, meal: meal ?? '', mode: mode ?? '' } });
    } catch {
      if (active.current) setStatus('error');
    }
  }

  function retry() {
    busy.current = false;
    setStatus('scanning');
  }

  function close() {
    active.current = false;
    // no history after a web reload or a deep link straight to /scan: go to Today instead
    if (router.canGoBack()) router.back();
    else router.replace('/today');
  }

  if (!permission) return <View style={styles.dark} />;

  if (!permission.granted) {
    // after "Don't allow" (iOS) or "Don't ask again" (Android) the system shows no prompt any more
    const blocked = !permission.canAskAgain && Platform.OS !== 'web';
    return (
      <SafeAreaView style={[styles.root, { padding: 24, gap: 16, justifyContent: 'center' }]}>
        <Text style={styles.h2}>Scan a barcode</Text>
        <Text style={styles.text}>
          {blocked
            ? 'Camera access is off for MediPlate. Turn it on in Settings to scan barcodes. You can also type the barcode in search.'
            : 'MediPlate needs the camera to read product barcodes. Nothing is recorded or stored.'}
        </Text>
        <Pressable accessibilityRole="button" style={styles.button}
          onPress={blocked ? () => Linking.openSettings().catch(() => {}) : requestPermission}>
          <Text style={styles.buttonText}>{blocked ? 'Open Settings' : 'Allow camera'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={styles.ghost} onPress={close}>
          <Text style={styles.ghostText}>Back</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.dark}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e'] }}
        onBarcodeScanned={status === 'scanning' ? onScan : undefined}
      />
      <SafeAreaView style={styles.overlay}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close scanner" style={styles.close} onPress={close}>
          <Text style={styles.closeText}>×</Text>
        </Pressable>
        <View style={styles.frame} />
        <View style={styles.panel}>
          {status === 'scanning' ? <Text style={styles.panelText}>Point the camera at the barcode</Text> : null}
          {status === 'looking' ? (
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.panelText}>Looking up {code}…</Text>
            </View>
          ) : null}
          {status === 'notfound' || status === 'error' ? (
            <View style={{ gap: 12 }}>
              <Text style={styles.panelText}>
                {status === 'notfound'
                  ? `Product ${code} is not in the database yet. Add it yourself with the values from the label — next time it will be found.`
                  : 'Could not look up this product. Check your connection.'}
              </Text>
              {status === 'notfound' ? (
                <Pressable accessibilityRole="button" style={styles.button}
                  onPress={() => router.replace({ pathname: '/addproduct', params: { barcode: code, meal: meal ?? '', mode: mode ?? '' } })}>
                  <Text style={styles.buttonText}>Add this product</Text>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" style={status === 'notfound' ? styles.ghost : styles.button} onPress={retry}>
                <Text style={status === 'notfound' ? styles.ghostText : styles.buttonText}>Scan again</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  dark: { flex: 1, backgroundColor: '#000' },
  h2: { fontSize: 28, fontWeight: '700', color: colors.ink },
  text: { fontSize: 15, lineHeight: 22, color: colors.muted },
  overlay: { flex: 1, justifyContent: 'space-between', padding: 20 },
  close: { alignSelf: 'flex-start', width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center' },
  closeText: { fontSize: 26, color: colors.ink, marginTop: -2 },
  frame: { alignSelf: 'center', width: 280, height: 170, borderRadius: 20, borderWidth: 3, borderColor: '#FFFFFF' },
  panel: { backgroundColor: colors.surface, borderRadius: 20, padding: 18 },
  panelText: { fontSize: 15, lineHeight: 21, color: colors.ink },
  button: { height: 52, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  ghost: { height: 44, alignItems: 'center', justifyContent: 'center' },
  ghostText: { color: colors.primary, fontSize: 15, fontWeight: '600' },
});
