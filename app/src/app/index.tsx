import { Redirect, router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSettings } from '../lib/settings';
import { isSupabaseConfigured } from '../lib/supabase';
import { colors, radius } from '../lib/theme';

const GOALS = ['Less salt', 'Cholesterol', 'Blood sugar', 'Kidney diet', 'More fibre', 'Gluten-free'];

export default function Welcome() {
  const { ready, settings } = useSettings();
  if (!ready) return <View style={{ flex: 1, backgroundColor: colors.surface }} />;
  if (settings.onboarded) return <Redirect href="/today" />;

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.circleBig} />
      <View style={styles.circleRing} />

      {/* scrolls when the text is large or the screen small, so "Get started" is never cut off */}
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={{ gap: 6 }}>
          <View style={styles.row}>
            <View style={styles.logo}><Text style={styles.logoPlus}>+</Text></View>
            <Text style={styles.brand}>MediPlate</Text>
          </View>
          <Text style={styles.byline}>by Dr. [name]</Text>
        </View>

        <View style={{ gap: 16 }}>
          <Text style={styles.h1} accessibilityRole="header" maxFontSizeMultiplier={1.3}>Eat for your health goal, not just a calorie count.</Text>
          <Text style={styles.lead}>
            Log what you eat, see exactly which product you choose, and share your log with your dietitian.
          </Text>
          <View style={styles.chips}>
            {GOALS.map((g) => (
              <Text key={g} style={styles.chip}>{g}</Text>
            ))}
          </View>
        </View>

        <View style={{ gap: 12 }}>
          <Pressable accessibilityRole="button" style={styles.button} onPress={() => router.push('/onboarding/goals')}>
            <Text style={styles.buttonText}>Get started</Text>
          </Pressable>
          {isSupabaseConfigured ? (
            <Pressable accessibilityRole="button" style={styles.ghost} onPress={() => router.push('/account')}>
              <Text style={styles.ghostText}>I already have an account</Text>
            </Pressable>
          ) : null}
          <Text style={styles.small}>MediPlate helps you log and understand your food. It does not give medical advice.</Text>
          {__DEV__ ? (
            <Text style={styles.dev}>
              Dev build · Supabase {isSupabaseConfigured ? 'connected' : 'not configured yet'}
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  ghost: { height: 44, alignItems: 'center', justifyContent: 'center' },
  ghostText: { fontSize: 15, fontWeight: '600', color: colors.primary },
  // overflow hidden keeps the decorative circles clipped
  root: { flex: 1, backgroundColor: colors.surface, overflow: 'hidden' },
  content: { flexGrow: 1, justifyContent: 'space-between', gap: 24, paddingHorizontal: 28, paddingVertical: 32 },
  circleBig: { position: 'absolute', top: -90, right: -110, width: 340, height: 340, borderRadius: 170, backgroundColor: colors.tint },
  circleRing: { position: 'absolute', top: 40, right: -20, width: 180, height: 180, borderRadius: 90, borderWidth: 18, borderColor: '#BBD7F5' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logo: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  logoPlus: { color: '#fff', fontSize: 24, fontWeight: '700', marginTop: -2 },
  brand: { fontSize: 22, fontWeight: '700', color: colors.ink },
  byline: { fontSize: 13, color: colors.muted, paddingLeft: 50 },
  h1: { fontSize: 38, lineHeight: 42, fontWeight: '700', color: colors.ink, letterSpacing: -0.5 },
  lead: { fontSize: 16, lineHeight: 24, color: colors.muted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { fontSize: 13, fontWeight: '500', backgroundColor: colors.bg, color: colors.primaryDark, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 20, overflow: 'hidden' },
  button: { height: 56, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  small: { fontSize: 12, lineHeight: 18, color: colors.muted, textAlign: 'center' },
  dev: { fontSize: 11, color: colors.muted, textAlign: 'center' },
});
