import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { confirmDestructive } from '../lib/confirm';
import { supabase } from '../lib/supabase';
import { useAccount } from '../lib/sync';
import { colors, radius, shadow } from '../lib/theme';
import { goBack } from '../lib/nav';

type Link = { id: string; status: 'pending' | 'active' | 'revoked'; share_log: boolean; dietitian_id: string; created_at: string; name: string | null };

// Share the food log with a dietitian: enter their code, pause or end sharing at any time.
export default function Share() {
  const { session } = useAccount();
  const uid = session?.user.id;
  const [links, setLinks] = useState<Link[] | null>(null);
  const [myName, setMyName] = useState('');
  const [savedName, setSavedName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  // loading failed (e.g. offline): say so instead of looking as if there is no connection
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    if (!supabase || !uid) return;
    setLoadError(false);
    const [l, me] = await Promise.all([
      supabase.from('care_links').select('id,status,share_log,dietitian_id,created_at').eq('patient_id', uid).eq('status', 'active').order('created_at'),
      supabase.from('profiles').select('display_name').eq('id', uid).maybeSingle(),
    ]);
    if (l.error || me.error) {
      setLoadError(true);
      return;
    }
    const rows = (l.data ?? []) as Omit<Link, 'name'>[];
    const dietitians = rows.length ? await supabase.from('profiles').select('id,display_name').in('id', rows.map((r) => r.dietitian_id)) : null;
    if (dietitians?.error) {
      setLoadError(true);
      return;
    }
    const names = dietitians?.data ?? [];
    setLinks(rows.map((r) => ({ ...r, name: names.find((n) => n.id === r.dietitian_id)?.display_name ?? null })));
    const n = me.data?.display_name ?? '';
    setMyName(n);
    setSavedName(n);
  }, [uid]);

  useEffect(() => {
    // fetch on open; setState happens after the network call
    void load(); // eslint-disable-line react-hooks/set-state-in-effect
  }, [load]);

  async function saveName() {
    if (!supabase || !uid) return;
    const { error } = await supabase.from('profiles').update({ display_name: myName.trim() || null }).eq('id', uid);
    if (error) setNote({ text: error.message, bad: true });
    else setSavedName(myName.trim());
  }

  async function redeem() {
    if (!supabase || code.trim().length < 6) return;
    setBusy(true);
    setNote(null);
    if (myName.trim() !== savedName) await saveName();
    const { error } = await supabase.rpc('redeem_care_code', { p_code: code });
    setBusy(false);
    if (error) {
      setNote({ bad: true, text: /invalid|used/i.test(error.message) ? 'This code is not valid or was already used. Check the code or ask your dietitian for a new one.' : error.message });
      return;
    }
    setCode('');
    setNote({ text: 'Connected. Your dietitian can now see your food log and goals.' });
    void load();
  }

  async function setSharing(link: Link, on: boolean) {
    if (!supabase) return;
    setLinks((cur) => cur?.map((l) => (l.id === link.id ? { ...l, share_log: on } : l)) ?? cur);
    const { error } = await supabase.from('care_links').update({ share_log: on }).eq('id', link.id);
    if (error) {
      console.warn('Sharing switch failed', error);
      // put the switch back first, so it is right even when reloading fails too
      setLinks((cur) => cur?.map((l) => (l.id === link.id ? { ...l, share_log: !on } : l)) ?? cur);
      setNote({ text: 'Could not change sharing. Check your internet and try again.', bad: true });
      void load();
    }
  }

  function disconnect(link: Link) {
    const go = async () => {
      if (!supabase) return;
      const { error } = await supabase.from('care_links').update({ status: 'revoked' }).eq('id', link.id);
      if (error) {
        console.warn('Stop sharing failed', error);
        setNote({ text: 'Could not stop sharing. Check your internet and try again.', bad: true });
      }
      void load();
    };
    const who = link.name || 'this dietitian';
    confirmDestructive(`Stop sharing with ${who}?`, 'They can no longer see your food log. To share again you need a new code from them.', 'Stop sharing',
      () => void go());
  }

  const errorCard = (
    <View style={[styles.card, shadow]}>
      <Text style={styles.text}>Could not load your dietitian connection. Check your internet and try again.</Text>
      <Pressable accessibilityRole="button" style={styles.button} onPress={() => void load()}>
        <Text style={styles.buttonText}>Try again</Text>
      </Pressable>
    </View>
  );

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back} onPress={() => goBack('/account')}>
            <Text style={styles.backText}>‹</Text>
          </Pressable>
          <Text style={styles.h2} accessibilityRole="header">My dietitian</Text>
        </View>

        <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          {!uid ? (
            <View style={[styles.card, shadow]}>
              <Text style={styles.text}>To share your food log you need an account, so your dietitian can see it on their computer.</Text>
              <Pressable accessibilityRole="button" style={styles.button} onPress={() => router.replace('/account')}>
                <Text style={styles.buttonText}>Sign in or create account</Text>
              </Pressable>
            </View>
          ) : links === null ? (
            loadError ? errorCard : <ActivityIndicator color={colors.primary} style={{ marginTop: 24 }} />
          ) : (
            <>
              {loadError ? errorCard : null}
              {links.map((l) => (
                <View key={l.id} style={[styles.card, shadow]}>
                  <Text style={styles.label}>Connected</Text>
                  <Text style={styles.big}>{l.name || 'Your dietitian'}</Text>
                  <Text style={styles.meta}>Since {new Date(l.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</Text>
                  <View style={styles.switchRow}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.text}>Share my food log</Text>
                      <Text style={styles.meta}>{l.share_log ? 'They can see your log and goals, including earlier days.' : 'Paused: they see nothing until you turn it back on.'}</Text>
                    </View>
                    <Switch value={l.share_log} onValueChange={(v) => void setSharing(l, v)} trackColor={{ true: colors.primary, false: colors.line }}
                      accessibilityLabel="Share my food log" />
                  </View>
                  <Pressable accessibilityRole="button" style={styles.ghost} onPress={() => disconnect(l)}>
                    <Text style={styles.ghostText}>Stop sharing for good</Text>
                  </Pressable>
                </View>
              ))}

              <View style={[styles.card, shadow]}>
                <Text style={styles.cardTitle}>{links.length ? 'Add another dietitian' : 'Connect with your dietitian'}</Text>
                <Text style={styles.meta}>
                  Your dietitian gives you a 6-character code. After connecting, they can see what you log and your goals. You can pause or stop this at any time.
                </Text>
                <Text style={styles.label}>Your name (shown to your dietitian)</Text>
                <TextInput value={myName} onChangeText={setMyName} onBlur={() => myName.trim() !== savedName && void saveName()}
                  placeholder="e.g. Abdi K." placeholderTextColor={colors.muted} accessibilityLabel="Your name" style={styles.input} />
                <Text style={styles.label}>Code</Text>
                <TextInput value={code} onChangeText={(t) => setCode(t.toUpperCase())} placeholder="ABC123" placeholderTextColor={colors.muted}
                  autoCapitalize="characters" autoCorrect={false} maxLength={8} accessibilityLabel="Code from your dietitian" style={[styles.input, styles.codeInput]} />
                {note ? <Text style={[styles.meta, note.bad && { color: colors.warnText }]}>{note.text}</Text> : null}
                <Pressable accessibilityRole="button" disabled={busy || code.replace(/[^A-Za-z0-9]/g, '').length < 6}
                  style={[styles.button, (busy || code.replace(/[^A-Za-z0-9]/g, '').length < 6) && { opacity: 0.5 }]} onPress={redeem}>
                  {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Connect</Text>}
                </Pressable>
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 20 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, paddingBottom: 16 },
  back: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 28, color: colors.ink, marginTop: -4 },
  h2: { fontSize: 28, fontWeight: '700', color: colors.ink },
  card: { backgroundColor: colors.surface, borderRadius: 18, padding: 16, gap: 10 },
  cardTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted },
  big: { fontSize: 20, fontWeight: '700', color: colors.ink },
  text: { fontSize: 15, lineHeight: 21, color: colors.ink },
  meta: { fontSize: 13, lineHeight: 19, color: colors.muted },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EDF3FA' },
  input: { height: 50, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surfaceSoft, paddingHorizontal: 14, fontSize: 16, color: colors.ink },
  codeInput: { fontSize: 22, fontWeight: '700', letterSpacing: 6, textAlign: 'center' },
  button: { height: 52, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  ghost: { height: 44, alignItems: 'center', justifyContent: 'center' },
  ghostText: { color: colors.warnText, fontSize: 15, fontWeight: '600' },
});
