import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ArrowLeft, ArrowUp, ArrowUpRight, Check, X, Plus } from 'lucide-react-native';
import { PressScale } from '@/components/daybook/MotionPrimitives';
import { type, useInk } from '@/components/daybook/style';
import { ChatIdeas, ChatInsight, type Insight } from '@/components/daybook/ChatCards';
import { MotionReveal } from '@/components/MotionReveal';
import { useQueryClient } from '@tanstack/react-query';
import { QK } from '@/lib/queryClient';
import { invalidateDecisionFeeds } from '@/hooks/useDecisions';
import { ApiError, request, TradingLockedError } from '@/lib/api';
import { useIsDemoSession } from '@/lib/demoSession';
import { useAuthStore } from '@/stores/authStore';

const links = {
  positions: 'Portfolio',
  approvals: 'Ledger',
  review: 'Trade review',
  strategies: 'Agents',
  settings: 'Settings',
} as const;
const prompts = [
  'What needs my approval?',
  'Explain my latest decision.',
  'Walk me through my recent exits.',
];
type Preview = { token: string; title: string; detail: string; expires_at: string };
type Reply = {
  cards?: Insight[];
  preview?: Preview;
  answer: string;
  destination?: keyof typeof links | null;
};
type Turn = Reply & { question: string };

export default function Chat() {
  const user = useAuthStore((s) => s.user?.userId);
  return <Conversation key={user} />;
}

function Conversation() {
  const ink = useInk();
  const router = useRouter();
  const demo = useIsDemoSession();
  // An installed iPhone app can keep the full layout height behind the keyboard.
  const [keyboardGap, setKeyboardGap] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    const fit = () => {
      const hidden = document.documentElement.clientHeight - viewport.height - viewport.offsetTop;
      setKeyboardGap(viewport.scale === 1 && hidden > 110 ? hidden : 0);
    };
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
    };
  }, []);
  const [turns, setTurns] = useState<Turn[]>([]);
  const cache = useQueryClient();
  const [submitting, setSubmitting] = useState(false);
  const composer = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const choose = (prompt: string) => {
    setDraft(prompt);
    setError('');
    composer.current?.focus();
  };
  const [draft, setDraft] = useState('');
  const [waiting, setWaiting] = useState('');
  const [error, setError] = useState('');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const flight = useRef<AbortController | null>(null);
  useEffect(() => () => flight.current?.abort(), []);
  const pending = turns[turns.length - 1]?.preview;
  useEffect(() => {
    if (!pending || submitting) return;
    const timer = setTimeout(
      () => {
        setTurns((prev) =>
          prev.map((t) =>
            t.preview?.token === pending.token
              ? {
                  ...t,
                  preview: undefined,
                  answer: 'Preview expired. Request another preview to continue.',
                }
              : t,
          ),
        );
      },
      Math.max(0, Date.parse(pending.expires_at) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [pending, submitting]);
  const primary = { color: ink.textPrimary };
  const secondary = { color: ink.textSecondary };
  const tile = { backgroundColor: ink.bgTile, borderColor: ink.hairline };

  async function decide(preview: Preview, confirm: boolean) {
    if (flight.current || demo || Date.now() >= Date.parse(preview.expires_at)) return;
    const controller = new AbortController();
    flight.current = controller;
    setSubmitting(true);
    setError('');
    const timer = setTimeout(() => controller.abort(), 45000);
    let result = '';
    try {
      const response = await request<Reply>('/api/v1/chat/confirm', {
        method: 'POST',
        body: { token: preview.token, confirm },
        signal: controller.signal,
      });
      result = response.answer;
    } catch (e) {
      if (e instanceof TradingLockedError) {
        setError('Unlock trading to confirm this action.');
        return;
      }
      result =
        e instanceof ApiError && e.status === 409
          ? 'This action is unavailable or has changed. Check the ledger before requesting another preview.'
          : confirm
            ? 'Couldn’t verify the result. Check the ledger before trying again.'
            : 'Cancellation unverified. The preview expires automatically.';
    } finally {
      clearTimeout(timer);
      flight.current = null;
      setSubmitting(false);
      if (confirm) {
        invalidateDecisionFeeds(cache);
        for (const queryKey of [QK.account, QK.pendingApprovals, ['positions']])
          void cache.invalidateQueries({ queryKey });
      }
    }
    setTurns((prev) =>
      prev.map((t) =>
        t.preview?.token === preview.token
          ? {
              ...t,
              preview: undefined,
              answer: result,
              destination: confirm ? 'approvals' : undefined,
            }
          : t,
      ),
    );
  }
  async function send(input: string) {
    const question = input.trim();
    if (!question || flight.current || demo || pending) return;
    setError('');
    setDraft('');
    const command = question
      .toLowerCase()
      .replace(/^(open|show|go to) (my )?/, '')
      .replace(/[.!]$/, '');
    const local = Object.entries(links).find(
      ([key, label]) => command === key || command === label.toLowerCase(),
    );
    if (local) {
      const destination = local[0] as keyof typeof links;
      router.push(`/${destination}`);
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setWaiting(question);
    const timer = setTimeout(() => controller.abort(), 48000);
    try {
      const history = turns.slice(-3).map(({ question, answer }) => ({ question, answer }));
      const reply = await request<Reply>('/api/v1/chat', {
        method: 'POST',
        body: { question, history },
        signal: controller.signal,
      });
      if (!reply.answer?.trim()) throw new Error('empty');
      setTurns((prev) => [...prev, { question, ...reply }]);
      void cache.invalidateQueries({ queryKey: ['agent-activity'] });
    } catch (err) {
      setDraft(question);
      const status = err instanceof ApiError ? err.status : 0;
      setError(
        status === 429
          ? 'Model allowance reached. Check usage in Agents.'
          : status === 503
            ? 'Market data or chat is unavailable. Try again shortly.'
            : status === 409
              ? 'Check your Alpaca paper connection in Settings.'
              : status === 401
                ? 'Sign in again to use chat.'
                : 'Couldn’t get a reply. Your question is ready to resend.',
      );
    } finally {
      clearTimeout(timer);
      flight.current = null;
      setWaiting('');
    }
  }
  const questionBubble = (question: string) => (
    <View style={[s.bubble, tile]}>
      <Text selectable style={[type.body, primary]}>
        {question}
      </Text>
    </View>
  );
  return (
    <SafeAreaView style={[s.fill, { backgroundColor: ink.bgCanvas }]}>
      <KeyboardAvoidingView
        style={[s.page, { marginBottom: keyboardGap }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[type.row, s.header, { borderColor: ink.hairline }]}>
          <PressScale
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={s.icon}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          >
            <ArrowLeft size={22} color={ink.textPrimary} />
          </PressScale>
          <Text accessibilityRole="header" style={[type.title, primary]}>
            Ask Morrow
          </Text>
          <PressScale
            accessibilityRole="button"
            accessibilityLabel="New conversation"
            disabled={!!waiting || submitting || !!pending}
            style={s.icon}
            onPress={() => {
              setTurns([]);
              setDraft('');
              setError('');
            }}
          >
            <Plus size={23} color={waiting ? ink.textTertiary : ink.accentText} />
          </PressScale>
        </View>
        <ScrollView
          style={s.fill}
          ref={scroll}
          contentContainerStyle={s.thread}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => {
            if (turns.length || waiting) scroll.current?.scrollToEnd({ animated: false });
          }}
        >
          {!turns.length && !waiting && (
            <View style={s.intro}>
              <Text style={[type.title, s.title, primary]}>What should we look at?</Text>
              <Text style={[type.body, secondary]}>
                {demo
                  ? 'Sign in with your own account to use chat.'
                  : 'Choose a question to edit or write your own.'}
              </Text>
              {!demo && (
                <>
                  <ChatIdeas onChoose={choose} />
                  <Text style={[type.label, s.author, secondary]}>Your journal</Text>
                  <View style={s.shortcuts}>
                    {prompts.map((q) => (
                      <PressScale
                        key={q}
                        accessibilityRole="button"
                        onPress={() => choose(q)}
                        style={[type.button, s.link, tile]}
                      >
                        <Text style={[type.label, primary]}>{q}</Text>
                      </PressScale>
                    ))}
                  </View>
                </>
              )}
            </View>
          )}
          {turns.map(({ question, answer, destination, preview, cards }, i) => (
            <View key={i} style={s.turn}>
              {questionBubble(question)}
              <MotionReveal duration={180} vertical={4}>
                <View style={s.response}>
                  <Text style={[type.label, s.author, { color: ink.accentText }]}>Morrow</Text>
                  <Text selectable accessibilityLiveRegion="polite" style={[type.body, primary]}>
                    {answer}
                  </Text>
                  {cards?.map((card, index) => (
                    <ChatInsight
                      key={index}
                      card={card}
                      onChoose={choose}
                      disabled={!!pending || !!waiting || submitting || demo}
                    />
                  ))}
                  {preview && (
                    <View
                      style={[
                        s.confirmCard,
                        { backgroundColor: ink.gainSubtle, borderColor: ink.mintSubtle },
                      ]}
                    >
                      <Text style={[type.label, { color: ink.gain }]}>Alpaca · Paper</Text>
                      <Text style={[type.title, primary]}>{preview.title}</Text>
                      <Text style={[type.body, primary]}>{preview.detail}</Text>
                      <Text style={[type.label, secondary]}>
                        Expires {new Date(preview.expires_at).toLocaleTimeString()}
                      </Text>
                      <View style={type.row}>
                        <PressScale
                          accessibilityRole="button"
                          containerStyle={s.fill}
                          accessibilityLabel={'Yes, confirm paper action: ' + preview.title}
                          disabled={submitting || !!waiting || demo}
                          haptic="medium"
                          onPress={() => void decide(preview, true)}
                          style={[type.button, { backgroundColor: ink.volt }]}
                        >
                          <Check size={18} color={ink.onVolt} />
                          <Text style={[type.body, s.author, { color: ink.onVolt }]}>Yes</Text>
                        </PressScale>
                        <PressScale
                          accessibilityRole="button"
                          accessibilityLabel="No, cancel action"
                          containerStyle={s.fill}
                          disabled={submitting || !!waiting}
                          onPress={() => void decide(preview, false)}
                          style={[type.button, { backgroundColor: ink.mintSubtle }]}
                        >
                          <X size={18} color={ink.textPrimary} />
                          <Text style={[type.body, primary]}>No</Text>
                        </PressScale>
                      </View>
                      {submitting && (
                        <Text accessibilityLiveRegion="polite" style={[type.label, secondary]}>
                          Checking…
                        </Text>
                      )}
                    </View>
                  )}
                  {destination && Object.hasOwn(links, destination) && (
                    <PressScale
                      accessibilityRole="button"
                      onPress={() => router.push(`/${destination}`)}
                      style={[type.button, tile, s.link]}
                    >
                      <Text style={[type.label, primary]}>{links[destination]}</Text>
                      <ArrowUpRight size={16} color={ink.accentText} />
                    </PressScale>
                  )}
                </View>
              </MotionReveal>
            </View>
          ))}
          {!!waiting && (
            <View style={s.turn}>
              {questionBubble(waiting)}
              <View style={s.progress}>
                <ActivityIndicator color={ink.accentPrimary} />
                <Text accessibilityLiveRegion="polite" style={[type.label, secondary]}>
                  Checking your request…
                </Text>
              </View>
            </View>
          )}
        </ScrollView>
        <View style={s.bottom}>
          {!!error && (
            <Text accessibilityRole="alert" style={[type.label, { color: ink.rose }]}>
              {error}
            </Text>
          )}
          <View style={[s.composer, tile, focused && { borderColor: ink.accentText }]}>
            <TextInput
              accessibilityLabel="Message Morrow"
              nativeID="morrow-message"
              ref={composer}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder={pending ? 'Confirm or cancel above' : 'Ask Morrow…'}
              placeholderTextColor={ink.textTertiary}
              value={draft}
              onChangeText={setDraft}
              multiline
              numberOfLines={1}
              maxLength={800}
              editable={!waiting && !demo && !submitting && !pending}
              blurOnSubmit={Platform.OS === 'web'}
              submitBehavior="submit"
              onSubmitEditing={() => void send(draft)}
              returnKeyType="send"
              style={[type.body, primary, s.field]}
            />
            <PressScale
              accessibilityRole="button"
              accessibilityLabel="Send message"
              disabled={!draft.trim() || !!waiting || demo || submitting || !!pending}
              onPress={() => void send(draft)}
              style={[
                s.icon,
                { backgroundColor: draft.trim() ? ink.accentPrimary : ink.bgTileInset },
              ]}
            >
              <ArrowUp size={22} color={draft.trim() ? ink.onAccent : ink.textTertiary} />
            </PressScale>
          </View>
          <Text style={[s.note, secondary]}>
            Paper only · Review each action before it runs. AI uses your model budget.
          </Text>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  confirmCard: { alignSelf: 'stretch', gap: 10, padding: 18, borderRadius: 24, borderWidth: 1 },
  fill: { flex: 1 },
  page: { flex: 1, width: '100%', maxWidth: 760, alignSelf: 'center' },
  header: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  icon: { height: 44, width: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  intro: { gap: 12, paddingVertical: 16 },
  title: { fontSize: 34, lineHeight: 39 },
  thread: { padding: 20, gap: 28 },
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  turn: { gap: 18 },
  bubble: {
    alignSelf: 'flex-end',
    maxWidth: '88%',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 21,
    borderBottomRightRadius: 6,
  },
  author: { fontWeight: '600' },
  response: { gap: 8, alignItems: 'flex-start' },
  link: { borderWidth: 1 },
  progress: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  bottom: { gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    padding: 7,
    paddingLeft: 17,
    borderRadius: 28,
    borderWidth: 1,
  },
  field: { flex: 1, minWidth: 0, minHeight: 44, maxHeight: 128, paddingVertical: 11 },
  note: { fontFamily: 'Figtree', fontSize: 12, lineHeight: 16, textAlign: 'center' },
});
