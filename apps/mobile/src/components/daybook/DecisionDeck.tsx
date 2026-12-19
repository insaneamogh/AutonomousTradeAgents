import * as Haptics from 'expo-haptics';
import { ArrowLeft, ArrowRight, ArrowUpRight, Clock3 } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import type { ApprovalProposalDto, DecisionSummaryDto } from '@app/shared-types';
import { paperTones } from '@app/ui/tokens';

import { usePendingApprovals } from '@/hooks/useApprovals';
import { useDecisions } from '@/hooks/useDecisions';
import { decisionText, fitReasons, isBlocked, strategyLabel } from '@/lib/decisionText';
import { formatMoney } from '../home/format';
import { CompanyLogo } from './CompanyLogo';
import { PressScale } from './MotionPrimitives';
import { Paper, type PaperTone } from './Paper';
import { instrument } from './companies';
import { driver, ease, type, useInk, useIsDark, useReduced } from './style';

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

function safeTimeLabel(value: string | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return value;
  }
}

function decision(d: DecisionSummaryDto): Card {
  const blocked = isBlocked(d);
  const finalAction =
    typeof d.finalAction === 'string' && d.finalAction ? d.finalAction : 'DECISION';
  const held = finalAction.toUpperCase() === 'HOLD';
  const action = finalAction.toLowerCase();
  const title = d.fillQty
    ? finalAction + ' · ' + d.fillQty + ' filled'
    : blocked
      ? 'Trade blocked'
      : held
        ? 'Held back'
        : action.charAt(0).toUpperCase() + action.slice(1) + ' proposal';
  return {
    id: d.id,
    symbol: d.symbol ?? '—',
    title,
    status: d.fillQty
      ? 'Filled'
      : blocked
        ? 'Risk check'
        : held
          ? 'Hold'
          : (d.userResponse ?? 'Decision'),
    copy: blocked
      ? [strategyLabel(d.riskVetoRule), ...fitReasons(d.selectorRationale)]
          .filter(Boolean)
          .join(' · ') || 'Blocked by risk checks'
      : fitReasons(d.selectorRationale).join(' · ') ||
        strategyLabel(d.selectedStrategy) ||
        'Open the ledger to see the full decision.',
    caption: 'Recorded',
    value: safeTimeLabel(d.triggeredAt),
    review: false,
    tone: blocked ? 'peach' : d.fillQty ? 'gold' : held ? 'lavender' : 'cyan',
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
  const fills = useDecisions({ action: 'FILLED', limit: 3 });
  const cards = useMemo(() => {
    const pendingList = Array.isArray(pending.data) ? pending.data : [];
    const recent = Array.isArray(history.data?.decisions) ? history.data.decisions : [];
    const fillList = Array.isArray(fills.data?.decisions) ? fills.data.decisions : [];
    return [
      ...pendingList.map(proposal),
      ...fillList.filter((d) => !recent.some((r) => r.id === d.id)).map(decision),
      ...recent
        .filter(
          (d) =>
            !(d.riskApproved && !d.userResponse && pendingList.some((p) => p.symbol === d.symbol)),
        )
        .map(decision),
    ];
  }, [fills.data, history.data, pending.data]);
  const [key, setKey] = useState('');
  const index = Math.max(
    0,
    cards.findIndex((c) => c.id === key),
  );
  const card = cards[index];
  const ink = useInk();
  const dark = useIsDark();
  const mode = dark ? 'dark' : 'light';
  const activeTone: PaperTone = card?.tone ?? 'blue';
  const p = paperTones[mode][activeTone];
  const reduced = useReduced();
  const x = useRef(new Animated.Value(0)).current;
  const lift = useRef(new Animated.Value(1)).current;
  const moving = useRef(false);
  const { width } = useWindowDimensions();
  const large = width > 960;
  const loading = pending.isLoading || history.isLoading || fills.isLoading;
  const failed = pending.isError || history.isError || fills.isError;
  const retry = () => {
    void fills.refetch();
    void pending.refetch();
    void history.refetch();
  };
  const go = useCallback(
    (delta: number) => {
      if (cards.length < 2 || moving.current) return;
      const next = cards[(index + delta + cards.length) % cards.length];
      if (!next) return;
      if (Platform.OS === 'ios' && reduced === false) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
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
          duration: 240,
          easing: ease,
        }),
        Animated.timing(lift, { toValue: 0, useNativeDriver: driver, duration: 200 }),
      ]).start(({ finished }) => {
        moving.current = false;
        if (!finished) {
          x.setValue(0);
          lift.setValue(1);
          return;
        }
        setKey(next.id);
        x.setValue(0);
        Animated.spring(lift, {
          toValue: 1,
          useNativeDriver: driver,
          stiffness: 340,
          damping: 26,
        }).start();
      });
    },
    [cards, index, lift, reduced, x],
  );
  const goRef = useRef(go);
  const countRef = useRef(cards.length);
  const reducedRef = useRef(reduced);
  goRef.current = go;
  countRef.current = cards.length;
  reducedRef.current = reduced;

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
      if (e.key === 'j' || e.key === 'k') goRef.current(e.key === 'j' ? 1 : -1);
    };
    document.addEventListener('keydown', browse);
    return () => document.removeEventListener('keydown', browse);
  }, []);

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        countRef.current > 1 &&
        !moving.current &&
        Math.abs(g.dx) > 12 &&
        Math.abs(g.dx) > Math.abs(g.dy) * 1.6,
      onPanResponderMove: (_, g) => {
        if (reducedRef.current === false) x.setValue(Math.min(110, Math.max(-110, g.dx * 0.65)));
      },
      onPanResponderRelease: (_, g) =>
        Math.abs(g.dx) > 48
          ? goRef.current(g.dx > 0 ? -1 : 1)
          : Animated.spring(x, {
              toValue: 0,
              overshootClamping: true,
              useNativeDriver: driver,
            }).start(),
      onPanResponderTerminate: () => {
        Animated.spring(x, {
          toValue: 0,
          overshootClamping: true,
          useNativeDriver: driver,
        }).start();
      },
    }),
  ).current;

  const { company } = instrument(card?.symbol ?? '');
  const length = cards.length;
  const backTone2: PaperTone = 'lavender';
  const backTone1: PaperTone = activeTone === 'peach' ? 'cyan' : 'peach';

  return (
    <View>
      <View style={[styles.stack, length > 1 ? styles.stackStacked : styles.stackSingle]}>
        {[2, 1].map((offset) => {
          if (length <= offset) return null;
          const bTone = offset === 2 ? backTone2 : backTone1;
          const bp = paperTones[mode][bTone];
          return (
            <View
              key={offset}
              style={[
                styles.shadowCard,
                offset === 2 ? styles.shadowBackFar : styles.shadowBackNear,
                {
                  top: 22 - offset * 10,
                  left: offset * 16,
                  right: offset * 16,
                  borderColor: bp.border,
                },
              ]}
            >
              <Paper tone={bTone} variant={offset === 2 ? 'waveC' : 'waveB'} intensity="soft" />
            </View>
          );
        })}

        <Animated.View
          {...pan.panHandlers}
          style={[
            styles.card,
            large ? styles.cardLarge : styles.cardSmall,
            {
              borderColor: p.border,
              opacity: lift,
              transform: [
                { translateX: x },
                {
                  rotate: x.interpolate({
                    inputRange: [-145, 145],
                    outputRange: ['-4deg', '4deg'],
                  }),
                },
                { translateY: lift.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) },
                { scale: lift.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) },
              ],
            },
          ]}
        >
          <Paper tone={activeTone} variant="waveA" />

          {card ? (
            <View style={type.row}>
              <CompanyLogo symbol={card.symbol} size={large ? 46 : 42} />
              <View style={styles.identity}>
                <Text numberOfLines={1} style={[styles.symbol, { color: p.ink }]}>
                  {company?.name ?? card.symbol}
                </Text>
                <Text numberOfLines={1} style={[styles.subSymbol, { color: p.muted }]}>
                  {company ? card.symbol : card.review ? 'Proposal' : 'Decision'}
                </Text>
              </View>
              <View
                style={[
                  styles.chip,
                  { backgroundColor: p.badgeBg, borderColor: p.border },
                ]}
              >
                {card.review ? <Clock3 size={13} color={p.badgeInk} /> : null}
                <Text style={[styles.status, { color: p.badgeInk }]}>{card.status}</Text>
              </View>
            </View>
          ) : (
            <Text style={[styles.emptyEyebrow, { color: p.muted }]}>Agent journal</Text>
          )}

          <View style={styles.copy}>
            <Text
              style={[
                styles.headline,
                large ? styles.headlineLarge : styles.headlineSmall,
                { color: p.ink },
              ]}
            >
              {card?.title ??
                (loading
                  ? 'Checking decisions…'
                  : failed
                    ? 'Journal unavailable'
                    : 'Your first decision')}
            </Text>
            <Text numberOfLines={3} style={[styles.description, { color: p.muted }]}>
              {card?.copy ??
                (loading
                  ? 'Loading recent activity.'
                  : failed
                    ? 'Check your connection and try again.'
                    : 'When agents run, you’ll see their picks, holds and blocked trades here.')}
            </Text>
          </View>

          <View style={[type.row, styles.actions]}>
            {card ? (
              <View style={styles.metaCol}>
                <Text style={[styles.metaLabel, { color: p.muted }]}>{card.caption}</Text>
                <Text
                  style={[
                    card.review ? styles.amountReview : styles.amountStandard,
                    { color: p.ink },
                  ]}
                >
                  {card.value}
                </Text>
              </View>
            ) : null}
            <PressScale
              accessibilityRole="button"
              disabled={loading && !card}
              haptic="medium"
              onPress={() => {
                if (moving.current) return;
                if (!card) return failed ? retry() : onLedger();
                if (card.review) onPick(card.id);
                else onDecision(card.id);
              }}
              style={[styles.ctaBtn, { backgroundColor: ink.cta }]}
            >
              <Text style={[styles.ctaLabel, { color: ink.ctaLabel }]}>
                {card ? (card.review ? 'Review' : 'See why') : failed ? 'Retry' : 'Open ledger'}
              </Text>
              <ArrowUpRight size={16} color={ink.ctaLabel} strokeWidth={2.2} />
            </PressScale>
          </View>
        </Animated.View>
      </View>

      {length > 1 ? (
        <View style={[type.row, styles.controls]}>
          <PressScale
            accessibilityRole="button"
            accessibilityLabel="Previous decision"
            onPress={() => go(-1)}
            haptic="selection"
            style={[
              styles.arrowBtn,
              { backgroundColor: ink.bgTile, borderColor: ink.hairline },
            ]}
          >
            <ArrowLeft size={17} color={ink.textPrimary} />
          </PressScale>
          <View
            accessibilityLabel={`Decision ${index + 1} of ${length}`}
            accessible
            style={styles.pages}
          >
            {length > 7 ? (
              <Text style={[styles.counterText, { color: ink.textSecondary }]}>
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
          <PressScale
            accessibilityRole="button"
            accessibilityLabel="Next decision"
            onPress={() => go(1)}
            haptic="selection"
            style={[
              styles.arrowBtn,
              { backgroundColor: ink.bgTile, borderColor: ink.hairline },
            ]}
          >
            <ArrowRight size={17} color={ink.textPrimary} />
          </PressScale>
        </View>
      ) : null}

      {card && failed ? (
        <PressScale onPress={retry} accessibilityRole="button" style={styles.errorWrap}>
          <Text style={[styles.errorText, { color: ink.rose }]}>
            {pending.isError ? 'Approval queue' : 'Decision history'} unavailable · Retry
          </Text>
        </PressScale>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { overflow: 'visible' },
  stackStacked: { paddingTop: 22 },
  stackSingle: { paddingTop: 0 },
  shadowCard: {
    position: 'absolute',
    height: 124,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  card: {
    borderRadius: 26,
    borderWidth: 1,
    overflow: 'hidden',
    justifyContent: 'space-between',
    gap: 20,
  },
  cardLarge: { minHeight: 312, padding: 26 },
  cardSmall: { minHeight: 268, padding: 20 },
  identity: { flex: 1, minWidth: 0, gap: 2 },
  symbol: {
    fontFamily: 'Figtree',
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
  },
  subSymbol: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '500',
  },
  emptyEyebrow: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  status: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  copy: { gap: 8 },
  headline: {
    fontFamily: 'Newsreader',
    letterSpacing: -1.1,
    paddingTop: 2,
  },
  headlineLarge: { fontSize: 40, lineHeight: 44 },
  headlineSmall: { fontSize: 34, lineHeight: 38 },
  description: {
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 22,
    maxWidth: 440,
  },
  actions: { flexWrap: 'wrap', gap: 12 },
  metaCol: { gap: 2 },
  metaLabel: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  amountReview: {
    fontFamily: 'Figtree',
    fontSize: 23,
    lineHeight: 28,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
  },
  amountStandard: {
    fontFamily: 'Figtree',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  ctaBtn: {
    minHeight: 46,
    paddingHorizontal: 18,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  ctaLabel: {
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
  controls: {
    justifyContent: 'center',
    gap: 14,
    marginTop: 14,
  },
  arrowBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pages: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  counterText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  marker: { height: 6, borderRadius: 6 },
  markerCurrent: { width: 22 },
  markerIdle: { width: 6 },
  shadowBackFar: { opacity: 0.72 },
  shadowBackNear: { opacity: 0.9 },
  errorWrap: { paddingVertical: 10, alignSelf: 'center' },
  errorText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
});
