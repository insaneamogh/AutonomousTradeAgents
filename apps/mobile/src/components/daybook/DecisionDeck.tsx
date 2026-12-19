import { decisionText, fitReasons, isBlocked, strategyLabel } from '@/lib/decisionText';
import { useEffect, useRef, useState } from 'react';
import {
  StyleSheet,
  Animated,
  Platform,
  PanResponder,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { ArrowLeft, ArrowRight, ArrowUpRight, Clock3 } from 'lucide-react-native';
import type { ApprovalProposalDto, DecisionSummaryDto } from '@app/shared-types';
import { usePendingApprovals } from '@/hooks/useApprovals';
import { useDecisions } from '@/hooks/useDecisions';
import { formatMoney } from '../home/format';
import { CompanyLogo } from './CompanyLogo';
import { instrument } from './companies';
import { Paper, type PaperTone } from './Paper';
import { useReduced, useInk, useIsDark, driver, ease, type } from './style';

interface Card {
  id: string;
  symbol: string;
  title: string;
  copy: string;
  status: string;
  value: string;
  caption: string;
  review: boolean;
  tone: PaperTone;
}
function proposal(p: ApprovalProposalDto): Card {
  const action = p.isOption
    ? p.optionAction === 'sell_to_close'
      ? 'Close'
      : 'Buy'
    : p.opensShort
      ? 'Short'
      : p.side === 'SELL'
        ? 'Sell'
        : 'Buy';
  const unit = p.isOption ? (p.contractType ?? 'contract') : 'share';
  const expired = !!p.expiresAt && Date.parse(p.expiresAt) <= Date.now();
  return {
    id: p.id,
    symbol: p.symbol,
    title: action + ' ' + p.qty + ' ' + unit + (p.qty === 1 ? '' : 's'),
    copy: decisionText(p.rationale),
    status: expired ? 'Expired' : 'To review',
    caption: 'Est. notional',
    value: formatMoney(p.estimatedNotional, instrument(p.symbol).currency, 2),
    review: true,
    tone: p.side === 'SELL' ? 'peach' : 'blue',
  };
}
function decision(d: DecisionSummaryDto): Card {
  const blocked = isBlocked(d);
  const held = d.finalAction.toUpperCase() === 'HOLD';
  const action = d.finalAction.toLowerCase();
  const title = d.fillQty ? d.finalAction + ' · ' + d.fillQty + ' filled' : blocked
    ? 'Trade blocked'
    : held
      ? 'Held back'
      : action.charAt(0).toUpperCase() + action.slice(1) + ' proposal';
  return {
    id: d.id,
    symbol: d.symbol,
    title,
    status: d.fillQty ? 'Filled' : blocked ? 'Risk check' : held ? 'Hold' : (d.userResponse ?? 'Decision'),
    copy: blocked
      ? [strategyLabel(d.riskVetoRule), ...fitReasons(d.selectorRationale)]
          .filter(Boolean)
          .join(' · ') || 'Blocked by risk checks'
      : fitReasons(d.selectorRationale).join(' · ') ||
        strategyLabel(d.selectedStrategy) ||
        'Open the ledger to see the full decision.',
    caption: 'Recorded',
    value: new Date(d.triggeredAt).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }),
    review: false,
    tone: blocked ? 'peach' : held ? 'lilac' : 'cyan',
  };
}

interface Props {
  onPick: (id: string) => void;
  onLedger: () => void;
  onDecision: (id: string) => void;
}
export function DecisionDeck({ onPick, onLedger, onDecision }: Props) {
  const pending = usePendingApprovals();
  const history = useDecisions({ limit: 10 });
  const fills = useDecisions({action:'FILLED',limit:3});
  const recent = history.data?.decisions ?? [];
  const cards = [
    ...(pending.data ?? []).map(proposal),
    ...(fills.data?.decisions ?? []).filter(d=>!recent.some(r=>r.id===d.id)).map(decision),
    ...recent
      .filter(
        (d) =>
          !(d.riskApproved && !d.userResponse && pending.data?.some((p) => p.symbol === d.symbol)),
      )
      .map(decision),
  ];
  const [key, setKey] = useState('');
  const index = Math.max(
    0,
    cards.findIndex((c) => c.id === key),
  );
  const card = cards[index];
  const ink = useInk();
  const reduced = useReduced();
  const x = useRef(new Animated.Value(0)).current;
  const lift = useRef(new Animated.Value(1)).current;
  const moving = useRef(false);
  const { width } = useWindowDimensions();
  const dark = useIsDark();
  const chip = dark ? '#00000040' : '#FFFFFFB8';
  const fg = dark ? ink.textPrimary : '#112B59';
  const large = width > 960;
  const loading = pending.isLoading || history.isLoading || fills.isLoading;
  const failed = pending.isError || history.isError || fills.isError;
  const retry = () => {
    void fills.refetch();
    void pending.refetch();
    void history.refetch();
  };
  const go = (delta: number) => {
    if (cards.length < 2 || moving.current) return;
    const next = cards[(index + delta + cards.length) % cards.length];
    if (!next) return;
    if (Platform.OS === 'ios' && reduced === false) {
      void import('expo-haptics')
        .then((h) => h.impactAsync(h.ImpactFeedbackStyle.Light))
        .catch(() => {});
    }
    if (reduced !== false) {
      setKey(next.id);
      return;
    }
    moving.current = true;
    Animated.parallel([
      Animated.timing(x, {
        toValue: -delta * 145,
        useNativeDriver: driver,
        duration: 280,
        easing: ease,
      }),
      Animated.timing(lift, { toValue: 0, useNativeDriver: driver, duration: 230 }),
    ]).start(({ finished }) => {
      moving.current = false;
      if (!finished) { x.setValue(0); lift.setValue(1); return; }
      setKey(next.id);
      x.setValue(0);
      Animated.spring(lift, {
        toValue: 1,
        useNativeDriver: driver,
        stiffness: 320,
        damping: 28,
      }).start();
    });
  };
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const browse = (e: KeyboardEvent) => {
      if (
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.defaultPrevented ||
        e.repeat ||
        (e.target as HTMLElement)?.closest?.(
          'input,textarea,select,[contenteditable=true],[role=dialog]',
        )
      )
        return;
      if (e.key === 'j' || e.key === 'k') go(e.key === 'j' ? 1 : -1);
    };
    document.addEventListener('keydown', browse);
    return () => document.removeEventListener('keydown', browse);
  });
  const reset = () =>
    Animated.spring(x, { toValue: 0, overshootClamping: true, useNativeDriver: driver }).start();
  const pan = PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) =>
      cards.length > 1 &&
      !moving.current &&
      Math.abs(g.dx) > 12 &&
      Math.abs(g.dx) > Math.abs(g.dy) * 1.6,
    onPanResponderMove: (_, g) => {
      if (!reduced) x.setValue(Math.min(110, Math.max(-110, g.dx * 0.65)));
    },
    onPanResponderRelease: (_, g) => (Math.abs(g.dx) > 48 ? go(g.dx > 0 ? -1 : 1) : reset()),
    onPanResponderTerminate: reset,
  });
  const { company } = instrument(card?.symbol ?? '');
  const length = cards.length;
  return (
    <View>
      <View style={[styles.stack, length > 1 ? styles.stackStacked : styles.stackSingle]}>
        {[2, 1].map(
          (offset) =>
            length > offset && (
              <View
                key={offset}
                style={[
                  styles.shadowCard,
                  { top: 20 - offset * 10, left: offset * 18, right: offset * 18 },
                ]}
              >
                <Paper tone={offset === 2 ? 'lilac' : card?.tone === 'peach' ? 'cyan' : 'peach'} />
              </View>
            ),
        )}
        <Animated.View
          {...pan.panHandlers}
          style={[
            styles.card,
            large ? styles.cardLarge : styles.cardSmall,
            {
              opacity: lift,
              transform: [
                { translateX: x },
                {
                  rotate: x.interpolate({
                    inputRange: [-145, 145],
                    outputRange: ['-4deg', '4deg'],
                  }),
                },
                { translateY: lift.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
                { scale: lift.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) },
              ],
            },
          ]}
        >
          <Paper tone={card?.tone ?? 'blue'} />
          {card ? (
            <View style={type.row}>
              <CompanyLogo symbol={card.symbol} size={large ? 46 : 42} />
              <View style={styles.identity}>
                <Text numberOfLines={1} style={[type.body, styles.symbol, { color: fg }]}>
                  {company?.name ?? card.symbol}
                </Text>
                <Text numberOfLines={1} style={[type.label, { color: fg }]}>
                  {company ? card.symbol : card.review ? 'Proposal' : 'Decision'}
                </Text>
              </View>
              <View style={[type.row, styles.chip, { backgroundColor: chip }]}>
                {card.review && <Clock3 size={14} color={fg} />}
                <Text style={[type.label, styles.status, { color: fg }]}>{card.status}</Text>
              </View>
            </View>
          ) : (
            <Text style={[type.label, { color: fg }]}>Agent journal</Text>
          )}
          <View style={styles.copy}>
            <Text
              style={[
                type.title,
                styles.headline,
                large ? styles.headlineLarge : styles.headlineSmall,
                { color: fg },
              ]}
            >
              {card?.title ??
                (loading
                  ? 'Checking decisions…'
                  : failed
                    ? 'Journal unavailable'
                    : 'Your first decision')}
            </Text>
            <Text numberOfLines={3} style={[type.body, styles.description, { color: fg }]}>
              {card?.copy ??
                (loading
                  ? 'Loading recent activity.'
                  : failed
                    ? 'Check your connection and try again.'
                    : 'When agents run, you’ll see their picks, holds and blocked trades here.')}
            </Text>
          </View>
          <View style={[type.row, styles.actions]}>
            {card && (
              <View>
                <Text style={[type.label, { color: fg }]}>{card.caption}</Text>
                <Text
                  style={[
                    type.number,
                    card.review ? styles.amountReview : styles.amountStandard,
                    { color: fg },
                  ]}
                >
                  {card.value}
                </Text>
              </View>
            )}
            <Pressable
              accessibilityRole="button"
              disabled={loading && !card}
              onPress={() => {
                if (moving.current) return;
                if (!card) return failed ? retry() : onLedger();
                if (card.review) onPick(card.id);
                else onDecision(card.id);
              }}
              className="active:opacity-80"
              style={[type.button, { backgroundColor: ink.cta }]}
            >
              <Text style={[type.body, { color: ink.ctaLabel }]}>
                {card ? (card.review ? 'Review' : 'See why') : failed ? 'Retry' : 'Open ledger'}
              </Text>
              <ArrowUpRight size={17} color={ink.ctaLabel} />
            </Pressable>
          </View>
        </Animated.View>
      </View>
      {length > 1 && (
        <View style={[type.row, styles.controls]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Previous decision"
            onPress={() => go(-1)}
            style={type.button}
          >
            <ArrowLeft size={18} color={ink.textPrimary} />
          </Pressable>
          <View
            accessibilityLabel={`Decision ${index + 1} of ${length}`}
            accessible
            style={styles.pages}
          >
            {length > 7 ? (
              <Text style={[type.label, { color: ink.textSecondary }]}>
                {index + 1} / {length}
              </Text>
            ) : (
              cards.map((c, i) => (
                <View
                  key={c.id}
                  style={[
                    styles.marker,
                    i === index ? styles.markerCurrent : styles.markerIdle,
                    { backgroundColor: i === index ? ink.accentPrimary : ink.borderStrong },
                  ]}
                />
              ))
            )}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next decision"
            onPress={() => go(1)}
            style={type.button}
          >
            <ArrowRight size={18} color={ink.textPrimary} />
          </Pressable>
        </View>
      )}
      {card && failed && (
        <Pressable onPress={retry} accessibilityRole="button">
          <Text style={[type.label, styles.error, { color: ink.rose }]}>
            {pending.isError ? 'Approval queue' : 'Decision history'} unavailable · Retry
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { overflow: 'hidden' },
  stackStacked: { paddingTop: 20 },
  stackSingle: { paddingTop: 0 },
  shadowCard: { position: 'absolute', height: 132, borderRadius: 24, overflow: 'hidden' },
  card: { borderRadius: 24, overflow: 'hidden', justifyContent: 'space-between', gap: 22 },
  cardLarge: { minHeight: 315, padding: 26 },
  cardSmall: { minHeight: 268, padding: 19 },
  identity: { flex: 1, gap: 2 },
  symbol: { fontSize: 18 },
  chip: { gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 20 },
  status: { textTransform: 'capitalize' },
  copy: { gap: 6 },
  headline: { letterSpacing: -1.2 },
  headlineLarge: { fontSize: 42 },
  headlineSmall: { fontSize: 34 },
  description: { maxWidth: 440 },
  actions: { flexWrap: 'wrap', gap: 10 },
  amountReview: { fontSize: 24 },
  amountStandard: { fontSize: 17 },
  controls: { justifyContent: 'center', gap: 12 },
  pages: { flexDirection: 'row', gap: 6 },
  marker: { height: 6, borderRadius: 6 },
  markerCurrent: { width: 21 },
  markerIdle: { width: 6 },
  error: { paddingVertical: 12 },
});
