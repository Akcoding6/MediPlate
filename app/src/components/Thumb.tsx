import { Image, StyleSheet, View } from 'react-native';
import { colors } from '../lib/theme';

export function Thumb({ uri, size = 44 }: { uri: string | null | undefined; size?: number }) {
  return (
    <View style={[styles.box, { width: size, height: size, borderRadius: size / 4.4 }]}>
      {uri ? <Image source={{ uri }} style={{ width: size - 8, height: size - 8 }} resizeMode="contain" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
