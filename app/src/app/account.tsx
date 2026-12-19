import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { confirmDestructive } from '../lib/confirm';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { deleteAccount, signOut, syncNow, useAccount } from '../lib/sync';
import { colors, radius, shadow } from '../lib/theme';
import { goBack } from '../lib/nav';

const changes = (n: number) => `${n} change${n === 1 ? '' : 's'}`;

// Plain-English text for errors from the sign-in and password reset calls.
function authMessage(msg: string) {
  return /network|fetch|load failed/i.test(msg) ? 'No internet connection. Check your connection and try again.'
    : /rate limit/i.test(msg) ? 'Too many emails were sent. Please try again later.'
    : msg;
}

// Optional account: without it everything stays on this phone only.
export default function Account() {
  const { email, sync } = useAccount();
  // 'reset' = forgot password: get a code by email, then choose a new password
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [mail, setMail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  const validMail = /^\S+@\S+\.\S+$/.test(mail.trim());
  const canSubmit = validMail && (mode === 'signup' ? password.length >= 8 : password.length > 0) && !busy;
  const canReset = validMail && /^\d{6,10}$/.test(code.trim()) && password.length >= 8 && !busy;
  // Sign out and Delete wait while a sync runs, so a first upload that is halfway is never wiped
  const locked = busy || sync.status === 'syncing';

  async function submit() {
    if (!supabase || !canSubmit) return;
    setBusy(true);
    setNote(null);
    try {
      if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email: mail.trim(), password });
        if (error) throw error;
        if (!data.session) {
          setMode('signin');
          setNote({ text: 'Account created. Open the email from MediPlate and tap the confirmation link, then come back and sign in.' });
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: mail.trim(), password });
        if (error) throw error;
      }
      setPassword('');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Something went wrong';
      setNote({
        bad: true,
        text: /confirm/i.test(msg) ? 'Please confirm your email first: tap the link in the email from MediPlate.'
          : /invalid login/i.test(msg) ? 'Email or password is not correct.'
          : authMessage(msg),
      });
    } finally {
      setBusy(false);
    }
  }

  function startReset() {
    setMode('reset');
    setCodeSent(false);
    setCode('');
    setPassword('');
    setNote(null);
  }

  function backToSignIn() {
    setMode('signin');
    setCodeSent(false);
    setCode('');
    setPassword('');
    setNote(null);
  }

  // Forgot password, step 1: Supabase emails a code (the email template must include it).
  async function sendCode() {
    if (!supabase || !validMail || busy) return;
    setBusy(true);
    setNote(null);
    const { error } = await supabase.auth.resetPasswordForEmail(mail.trim());
    setBusy(false);
    if (error) {
      setNote({ bad: true, text: authMessage(error.message) });
      return;
    }
    setCodeSent(true);
    setNote({ text: 'If there is an account for this email, we sent it a 6-digit code. Enter the code and choose a new password.' });
  }

  // Step 2: the code signs the user in, then the new password is saved.
  async function saveNewPassword() {
    if (!supabase || !canReset) return;
    setBusy(true);
    setNote(null);
    try {
      const { error } = await supabase.auth.verifyOtp({ email: mail.trim(), token: code.trim(), type: 'recovery' });
      if (error) throw error;
      const { error: saveError } = await supabase.auth.updateUser({ password });
      setPassword('');
      setCode('');
      setCodeSent(false);
      setMode('signin');
      setNote(saveError
        ? { bad: true, text: `You are signed in, but the new password was not saved: ${authMessage(saveError.message)}` }
        : { text: 'Your new password is saved. You are signed in.' });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Something went wrong';
      setNote({
        bad: true,
        text: /expired|invalid/i.test(msg) ? 'This code is not correct or has expired. Check the email or ask for a new code.' : authMessage(msg),
      });
    } finally {
      setBusy(false);
    }
  }

  // Never throws away changes that are not in the account yet without asking first.
  async function doSignOut(discardPending: boolean) {
    setBusy(true);
    setNote(null);
    const r = await signOut(discardPending);
    setBusy(false);
    if (!r) return;
    if ('pending' in r && r.notUploaded) {
      confirmDestructive(
        'Your data is not in your account yet',
        'Your food log and saved meals on this phone have not been uploaded to your account yet. Tap Sync now and wait until it says Synced, then sign out. If you sign out now, they are lost.',
        'Sign out anyway',
        () => void doSignOut(true),
      );
    } else if ('pending' in r) {
      const one = r.pending === 1;
      const lost = `If you sign out now, ${one ? 'it is' : 'they are'} lost.`;
      confirmDestructive(
        `${changes(r.pending)} not backed up yet`,
        // 'server': the phone is online but the account refused the change, so waiting for internet does not help
        r.reason === 'server'
          ? `${one ? 'This change' : 'These changes'} could not be saved to your account. ${lost}`
          : `${one ? 'This change is' : 'These changes are'} only on this phone. Connect to the internet and wait until it says Synced, then sign out. ${lost}`,
        'Sign out anyway',
        () => void doSignOut(true),
      );
    } else setNote({ bad: true, text: r.error });
  }

  function confirmSignOut() {
    confirmDestructive('Sign out?', 'Your data stays safe in your account. It is removed from this phone until you sign in again.', 'Sign out',
      () => void doSignOut(false));
  }

  async function doDelete() {
    setBusy(true);
    setNote(null);
    const error = await deleteAccount();
    setBusy(false);
    setNote(error ? { bad: true, text: error } : { text: 'Your account and all its data were deleted.' });
  }

  function confirmDelete() {
    confirmDestructive(
      'Delete your account and data?',
      'This permanently deletes your account and everything in it: food log, goals, saved meals, own products and dietitian connections. Your dietitian can no longer see your data. This cannot be undone.',
      'Delete',
      () => void doDelete(),
    );
  }

  const syncText =
    sync.status === 'syncing' ? 'Syncing…'
      : sync.status === 'synced' ? `Synced${sync.at ? ` at ${new Date(sync.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}`
      : sync.status === 'error' ? `Not synced: ${sync.message ?? 'unknown error'}`
      : 'Not signed in';

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back} onPress={() => goBack('/today')}>
            <Text style={styles.backText}>‹</Text>
          </Pressable>
          <Text style={styles.h2} accessibilityRole="header">Account</Text>
        </View>

        <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          {!isSupabaseConfigured ? (
            <View style={[styles.card, shadow]}>
              <Text style={styles.text}>Accounts are not set up in this build yet.</Text>
            </View>
          ) : email ? (
            <>
              <View style={[styles.card, shadow]}>
                <Text style={styles.label}>Signed in as</Text>
                <Text style={styles.big}>{email}</Text>
                <View style={styles.syncRow}>
                  {sync.status === 'syncing' ? <ActivityIndicator color={colors.primary} /> : (
                    <View style={[styles.dot, { backgroundColor: sync.status === 'synced' ? '#2E9E5B' : sync.status === 'error' ? colors.warn : colors.line }]} />
                  )}
                  <Text style={[styles.meta, { flex: 1 }]}>{syncText}</Text>
                  {sync.status !== 'syncing' ? (
                    <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void syncNow()}>
                      <Text style={styles.link}>Sync now</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
              <Pressable accessibilityRole="button" style={[styles.card, shadow, styles.shareCard]} onPress={() => router.push('/share')}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.big}>My dietitian</Text>
                  <Text style={styles.meta}>Share your food log with your dietitian using their code.</Text>
                </View>
                <Text style={styles.chev}>›</Text>
              </Pressable>
              <View style={[styles.card, shadow]}>
                <Text style={styles.text}>
                  Your food log, goals, saved meals and own products are stored in your account (EU servers). Only you can see them, unless you share your log with a dietitian.
                </Text>
              </View>
              {note ? <Text style={[styles.meta, note.bad && { color: colors.warnText }]}>{note.text}</Text> : null}
              <Pressable accessibilityRole="button" disabled={locked} accessibilityState={{ disabled: locked }}
                style={[styles.ghost, locked && { opacity: 0.5 }]} onPress={confirmSignOut}>
                {busy ? <ActivityIndicator color={colors.primary} /> : <Text style={styles.ghostText}>Sign out</Text>}
              </Pressable>
              <Pressable accessibilityRole="button" disabled={locked} accessibilityState={{ disabled: locked }}
                style={[styles.ghost, locked && { opacity: 0.5 }]} onPress={confirmDelete}>
                <Text style={styles.deleteText}>Delete my account and data</Text>
              </Pressable>
            </>
          ) : (
            <>
              <View style={[styles.card, shadow]}>
                <Text style={styles.text}>
                  With an account your data is backed up and works on a new phone. Later you can share your log with your dietitian. Without an account everything stays on this phone.
                </Text>
              </View>
              {mode === 'reset' ? (
                <View style={[styles.card, shadow]}>
                  <Text style={styles.big} accessibilityRole="header">Reset your password</Text>
                  <Text style={styles.meta}>
                    {codeSent ? 'Type the code from the email and choose a new password.' : 'Enter the email of your account. We will email you a 6-digit code.'}
                  </Text>
                  <TextInput value={mail} onChangeText={setMail} placeholder="Email" placeholderTextColor={colors.muted} autoCapitalize="none"
                    autoComplete="email" keyboardType="email-address" textContentType="emailAddress" accessibilityLabel="Email" style={styles.input} />
                  {codeSent ? (
                    <>
                      <TextInput value={code} onChangeText={(t) => setCode(t.replace(/\D/g, ''))} placeholder="6-digit code" placeholderTextColor={colors.muted}
                        keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={10}
                        accessibilityLabel="Code from the email" style={styles.input} />
                      <TextInput value={password} onChangeText={setPassword} placeholder="New password (at least 8 characters)"
                        placeholderTextColor={colors.muted} secureTextEntry autoCapitalize="none" autoComplete="new-password" textContentType="newPassword"
                        accessibilityLabel="New password" style={styles.input} />
                    </>
                  ) : null}
                  {note ? <Text style={[styles.meta, note.bad && { color: colors.warnText }]}>{note.text}</Text> : null}
                  {codeSent ? (
                    <Pressable accessibilityRole="button" disabled={!canReset} style={[styles.button, !canReset && { opacity: 0.5 }]} onPress={saveNewPassword}>
                      {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Save new password</Text>}
                    </Pressable>
                  ) : (
                    <Pressable accessibilityRole="button" disabled={!validMail || busy} style={[styles.button, (!validMail || busy) && { opacity: 0.5 }]} onPress={sendCode}>
                      {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Email me a code</Text>}
                    </Pressable>
                  )}
                  <View style={styles.linkRow}>
                    <Pressable accessibilityRole="button" hitSlop={8} onPress={backToSignIn}>
                      <Text style={styles.link}>Back to sign in</Text>
                    </Pressable>
                    {codeSent ? (
                      <Pressable accessibilityRole="button" hitSlop={8} disabled={busy} onPress={sendCode}>
                        <Text style={styles.link}>Send a new code</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ) : (
                <View style={[styles.card, shadow]}>
                  <View style={styles.tabs}>
                    {(['signin', 'signup'] as const).map((m) => (
                      <Pressable key={m} accessibilityRole="tab" accessibilityState={{ selected: mode === m }} onPress={() => { setMode(m); setNote(null); }}
                        style={[styles.tab, mode === m && styles.tabOn]}>
                        <Text style={[styles.tabText, mode === m && styles.tabTextOn]}>{m === 'signin' ? 'Sign in' : 'Create account'}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <TextInput value={mail} onChangeText={setMail} placeholder="Email" placeholderTextColor={colors.muted} autoCapitalize="none"
                    autoComplete="email" keyboardType="email-address" textContentType="emailAddress" accessibilityLabel="Email" style={styles.input} />
                  <TextInput value={password} onChangeText={setPassword} placeholder={mode === 'signup' ? 'Password (at least 8 characters)' : 'Password'}
                    placeholderTextColor={colors.muted} secureTextEntry autoCapitalize="none"
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} textContentType={mode === 'signup' ? 'newPassword' : 'password'}
                    accessibilityLabel="Password" style={styles.input} />
                  {note ? <Text style={[styles.meta, note.bad && { color: colors.warnText }]}>{note.text}</Text> : null}
                  <Pressable accessibilityRole="button" disabled={!canSubmit} style={[styles.button, !canSubmit && { opacity: 0.5 }]} onPress={submit}>
                    {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>{mode === 'signin' ? 'Sign in' : 'Create account'}</Text>}
                  </Pressable>
                  {mode === 'signin' ? (
                    <Pressable accessibilityRole="button" hitSlop={8} style={styles.forgot} onPress={startReset}>
                      <Text style={styles.link}>Forgot password?</Text>
                    </Pressable>
                  ) : null}
                </View>
              )}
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
  card: { backgroundColor: colors.surface, borderRadius: 18, padding: 16, gap: 12 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted },
  big: { fontSize: 18, fontWeight: '700', color: colors.ink },
  text: { fontSize: 14, lineHeight: 21, color: colors.ink },
  meta: { fontSize: 13, lineHeight: 19, color: colors.muted },
  link: { fontSize: 14, fontWeight: '600', color: colors.primary },
  shareCard: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: '#9CC8F2' },
  chev: { fontSize: 28, color: colors.primary },
  syncRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  tabs: { flexDirection: 'row', backgroundColor: colors.bg, borderRadius: 12, padding: 4 },
  tab: { flex: 1, height: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: colors.surface },
  tabText: { fontSize: 14, fontWeight: '600', color: colors.muted },
  tabTextOn: { color: colors.primary },
  input: { height: 50, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surfaceSoft, paddingHorizontal: 14, fontSize: 16, color: colors.ink },
  button: { height: 52, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  ghost: { height: 48, alignItems: 'center', justifyContent: 'center' },
  ghostText: { color: colors.warnText, fontSize: 15, fontWeight: '600' },
  deleteText: { color: colors.warnText, fontSize: 14, fontWeight: '500', textDecorationLine: 'underline' },
  forgot: { alignSelf: 'center', paddingVertical: 4 },
  linkRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
