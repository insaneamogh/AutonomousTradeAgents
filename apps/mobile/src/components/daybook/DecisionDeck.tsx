import { ArrowLeft, ArrowRight, ArrowUpRight, Clock3 } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { SPRING, haptic } from '@app/ui/press';
import type { ApprovalProposalDto, DecisionSummaryDto } from '@app/shared-types';

import { usePendingApprovals } from '@/hooks/useApprovals';
import { useDecisions } from '@/hooks/useDecisions';
import { decisionText, fitReasons, isBlocked, strategyLabel } from '@/lib/decisionText';
import { formatMoney } from '../home/format';
import { CompanyLogo } from './CompanyLogo';
import { PressScale } from './MotionPrimitives';
import { DecisionPaper, paperTones, type PaperTone } from './DecisionPaper';
import { instrument } from './companies';
import { type, useInk, useIsDark, useReduced } from './style';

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
    tone: blocked ? 'peach' : d.fillQty ? 'cyan' : held ? 'lavender' : 'blue',
  };
}

/** The card waiting underneath: rises in step with the drag toward it. */
function Underlay({
  side,
  drag,
  owner,
  topId,
  width,
  children,
}: {
  /** Which drag direction uncovers this card: -1 leftwards, 1 rightwards. */
  side: 1 | -1;
  drag: SharedValue<number>;
  owner: SharedValue<string>;
  topId: string;
  width: number;
  children: ReactNode;
}) {
  // With only one other card it sits under both directions.
  const style = useAnimatedStyle(() => {
    const x = owner.value === topId ? drag.value : 0;
    const shown = Math.max(0, Math.min(1, (x * side) / (width * 0.6)));
    return {
      opacity: Math.min(1, shown * 5),
      transform: [{ translateY: 14 * (1 - shown) }, { scale: 0.94 + 0.06 * shown }],
    };
  }, [side, topId, width]);
  return (
    <Animated.View
      pointerEvents="none"
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, style]}
    >
      {children}
    </Animated.View>
  );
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
  const reduced = useReduced();
  const { width } = useWindowDimensions();
  const large = width > 960;
  const loading = pending.isLoading || history.isLoading || fills.isLoading;
  const failed = pending.isError || history.isError || fills.isError;
  const retry = () => {
    void fills.refetch();
    void pending.refetch();
    void history.refetch();
  };

  const length = cards.length;
  const neighbour = (delta: number) =>
    length > 1 ? cards[(index + delta + length) % length] : undefined;
  const after = neighbour(1);
  const before = neighbour(-1);
  const topId = card?.id ?? '';

  // The drag belongs to one card: once another is on top it reads as zero, so
  // committing a swipe never flashes the new card off-screen.
  const drag = useSharedValue(0);
  const origin = useSharedValue(0);
  const owner = useSharedValue('');
  const commit = (id: string) => {
    haptic('selection');
    setKey(id);
  };
  /** delta +1 leaves to the left, -1 to the right. */
  const go = (delta: number, velocity = 0) => {
    const next = neighbour(delta);
    if (!next) return;
    if (reduced !== false) return commit(next.id);
    if (owner.value !== topId) {
      owner.value = topId;
      drag.value = 0;
    }
    const distance = -delta * width - drag.value;
    // A flick finishes sooner; never slower than the 220ms exit.
    const duration = Math.max(
      140,
      Math.min(220, velocity ? Math.abs(distance / velocity) * 1000 : 220),
    );
    drag.value = withTiming(-delta * width, { duration }, (finished) => {
      if (finished) runOnJS(commit)(next.id);
    });
  };

  // Browsing only. A swipe changes which card is on top and nothing else.
  const follow = reduced === false;
  const pan = Gesture.Pan()
    .enabled(length > 1)
    .activeOffsetX([-12, 12])
    .failOffsetY([-10, 10])
    .onStart(() => {
      // Catching a card mid-flight stops it where it is.
      cancelAnimation(drag);
      if (owner.value !== topId) {
        owner.value = topId;
        drag.value = 0;
      }
      origin.value = drag.value;
    })
    .onUpdate((e) => {
      if (follow) drag.value = origin.value + e.translationX;
    })
    .onEnd((e) => {
      const thrown = (follow ? drag.value : e.translationX) + e.velocityX * 0.15;
      if (Math.abs(thrown) > width * 0.28) runOnJS(go)(thrown < 0 ? 1 : -1, e.velocityX);
      else drag.value = withSpring(0, { ...SPRING, velocity: e.velocityX });
    });

  const goRef = useRef(go);
  goRef.current = go;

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
          'input,textarea,select,[contenteditable=true],[role=dialog],[role=slider]',
        )
      )
        return;
      if (e.key === 'j' || e.key === 'k') goRef.current(e.key === 'j' ? 1 : -1);
    };
    document.addEventListener('keydown', browse);
    return () => document.removeEventListener('keydown', browse);
  }, []);

  const topStyle = useAnimatedStyle(() => {
    const x = owner.value === topId ? drag.value : 0;
    return {
      transform: [{ translateX: x }, { rotate: `${(x / width) * 9}deg` }],
    };
  }, [topId, width]);

  const act = (c: Card | undefined) => {
    if (!c) return failed ? retry() : onLedger();
    if (c.review) onPick(c.id);
    else onDecision(c.id);
  };

  /** One card's content; underlays are the same face, inert. */
  const face = (c: Card | undefined, inert = false) => {
    const tone: PaperTone = c?.tone ?? 'blue';
    const p = paperTones[mode][tone];
    const { company } = instrument(c?.symbol ?? '');
    return (
      <View
        style={[styles.card, large ? styles.cardLarge : styles.cardSmall, { borderColor: p.border }]}
      >
        <DecisionPaper tone={tone} />
          {c ? (
            <View style={type.row}>
              <CompanyLogo symbol={c.symbol} size={large ? 46 : 42} />
              <View style={styles.identity}>
                <Text numberOfLines={1} style={[styles.symbol, { color: p.ink }]}>
                  {company?.name ?? c.symbol}
                </Text>
                <Text numberOfLines={1} style={[styles.subSymbol, { color: p.muted }]}>
                  {company ? c.symbol : c.review ? 'Proposal' : 'Decision'}
                </Text>
              </View>
              <View
                style={[
                  styles.chip,
                  { backgroundColor: p.badgeBg, borderColor: p.border },
                ]}
              >
                {c.review ? <Clock3 size={13} color={p.badgeInk} /> : null}
                <Text style={[styles.status, { color: p.badgeInk }]}>{c.status}</Text>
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
              {c?.title ??
                (loading
                  ? 'Checking decisions…'
                  : failed
                    ? 'Journal unavailable'
                    : 'Your first decision')}
            </Text>
            <Text numberOfLines={3} style={[styles.description, { color: p.muted }]}>
              {c?.copy ??
                (loading
                  ? 'Loading recent activity.'
                  : failed
                    ? 'Check your connection and try again.'
                    : 'When agents run, you’ll see their picks, holds and blocked trades here.')}
            </Text>
          </View>

          <View style={[type.row, styles.actions]}>
            {c ? (
              <View style={styles.metaCol}>
                <Text style={[styles.metaLabel, { color: p.muted }]}>{c.caption}</Text>
                <Text
                  style={[
                    c.review ? styles.amountReview : styles.amountStandard,
                    { color: p.ink },
                  ]}
                >
                  {c.value}
                </Text>
              </View>
            ) : null}
            <PressScale
              accessibilityRole="button"
              disabled={loading && !c}
              // The cards underneath are pictures: nothing in them takes focus.
              {...(inert ? { focusable: false, tabIndex: -1 as const } : null)}
              onPress={() => act(c)}
              style={[styles.ctaBtn, { backgroundColor: ink.cta }]}
            >
              <Text style={[styles.ctaLabel, { color: ink.ctaLabel }]}>
                {c ? (c.review ? 'Review' : 'See why') : failed ? 'Retry' : 'Open ledger'}
              </Text>
              <ArrowUpRight size={16} color={ink.ctaLabel} strokeWidth={2.2} />
            </PressScale>
          </View>
      </View>
    );
  };

  return (
    <View>
      <View style={[styles.stack, length > 1 ? styles.stackStacked : styles.stackSingle]}>
        {[2, 1].map((offset) => {
          if (length <= offset) return null;
          const bTone: PaperTone =
            offset === 2 ? 'lavender' : (card?.tone === 'peach' ? 'cyan' : 'peach');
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
              <DecisionPaper tone={bTone} back />
            </View>
          );
        })}

        <View>
          {after ? (
            <Underlay key={'n' + after.id} side={-1} drag={drag} owner={owner} topId={topId} width={width}>
              {face(after, true)}
            </Underlay>
          ) : null}
          {before && before.id !== after?.id ? (
            <Underlay key={'p' + before.id} side={1} drag={drag} owner={owner} topId={topId} width={width}>
              {face(before, true)}
            </Underlay>
          ) : null}
          <GestureDetector gesture={pan}>
            {/* The gesture's view stays put; the moving layer is per card, so a
                new card mounts at rest. */}
            <View>
              <Animated.View key={topId} style={topStyle}>
                {face(card)}
              </Animated.View>
            </View>
          </GestureDetector>
        </View>
      </View>

      {length > 1 ? (
        <View style={[type.row, styles.controls]}>
          <PressScale
            accessibilityRole="button"
            accessibilityLabel="Previous decision"
            onPress={() => go(-1)}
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
