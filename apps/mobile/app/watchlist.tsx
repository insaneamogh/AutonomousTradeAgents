import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  Check,
  ListFilter,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react-native';
import { Fragment, useState } from 'react';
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

import type { WatchlistAssetClass } from '@app/shared-types';
import { ErrorState, Skeleton } from '@app/ui';
import { paperTones } from '@app/ui/tokens';

import { HeroHeadline } from '@/components/bento';
import {
  CompanyLogo,
  IconSquircle,
  Paper,
  PressScale,
} from '@/components/daybook';
import { instrument } from '@/components/daybook/companies';
import { useInk, useIsDark } from '@/components/daybook/style';
import { MotionReveal } from '@/components/MotionReveal';
import { useBrokerConnections } from '@/hooks/useBrokerConnections';
import { useSymbolSearch } from '@/hooks/useSymbolSearch';
import {
  useAddWatchlistSymbol,
  useRemoveWatchlistSymbol,
  useWatchlist,
} from '@/hooks/useWatchlist';
import { ApiError } from '@/lib/api';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';
import { goBack } from '@/lib/navigation';

const SYMBOL_PATTERN = /^[A-Z][A-Z0-9.-]{0,9}$/;
const MAX_SYMBOLS = 30;
const ALPACA_DEFAULTS = [
  'SPY',
  'QQQ',
  'AAPL',
  'NVDA',
  'MSFT',
  'GOOG',
  'AMZN',
  'META',
  'TSLA',
  'JPM',
] as const;

export default function WatchlistScreen() {
  const router = useRouter();
  const ink = useInk();
  const dark = useIsDark();
  const tones = paperTones[dark ? 'dark' : 'light'];
  const isDemo = useIsDemoSession();

  const { data: items, isLoading, isError, refetch } = useWatchlist();
  const { data: connections } = useBrokerConnections();
  const addSymbol = useAddWatchlistSymbol();
  const removeSymbol = useRemoveWatchlistSymbol();

  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [assetClass, setAssetClass] = useState<WatchlistAssetClass>('equity');
  const [savedSymbol, setSavedSymbol] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  const search = useSymbolSearch(draft, { limit: 6 });
  const hits = search.data ?? [];

  const alpacaConn = connections?.find(
    (c) => c.broker === 'alpaca' && c.status === 'active',
  );
  const subtitle = alpacaConn
    ? alpacaConn.isPaper
      ? 'Alpaca paper account · US stocks & ETFs'
      : 'Alpaca live account · US stocks & ETFs'
    : 'Alpaca base universe · US stocks & ETFs';

  const list = (() => {
    const raw = items ?? [];
    const saved = raw.find((i) => i.id === savedId);
    return saved ? [saved, ...raw.filter((i) => i.id !== savedId)] : raw;
  })();

  const commitSymbol = (raw: string) => {
    if (isDemo || addSymbol.isPending || resetting) return;
    setSavedSymbol(null);
    setSavedId(null);
    setRemoveError(null);
    setShowSuggestions(false);

    const symbol = raw.trim().toUpperCase();
    if (!symbol) {
      setError('Enter a US stock or ETF ticker first.');
      return;
    }
    if (!SYMBOL_PATTERN.test(symbol)) {
      setError(`"${symbol}" isn't a valid US stock or ETF ticker.`);
      return;
    }
    if (
      items?.some(
        (item) => item.symbol === symbol && item.assetClass === assetClass,
      )
    ) {
      setError(`${symbol} is already on your ${assetClass} watchlist.`);
      return;
    }

    setError(null);
    addSymbol.mutate(
      { symbol, assetClass },
      {
        onSuccess: (saved) => {
          setSavedSymbol(saved.symbol);
          setSavedId(saved.id);
          setDraft('');
          setShowSuggestions(false);
        },
        onError: (err) => {
          const detail =
            err instanceof ApiError &&
            typeof (err.body as { detail?: string })?.detail === 'string'
              ? (err.body as { detail: string }).detail
              : "Couldn't add that symbol. Verify it's tradable on Alpaca and try again.";
          setError(detail);
        },
      },
    );
  };

  const handleRemove = (symbol: string) => {
    if (isDemo || removeSymbol.isPending || resetting) return;
    setRemoveError(null);
    setSavedSymbol(null);
    removeSymbol.mutate(symbol, {
      onError: (err) => {
        const detail =
          err instanceof ApiError &&
          typeof (err.body as { detail?: string })?.detail === 'string'
            ? (err.body as { detail: string }).detail
            : `Couldn't remove ${symbol}. Try again.`;
        setRemoveError(detail);
      },
    });
  };

  const handleResetDefaults = async () => {
    if (isDemo || resetting || !list.length) return;
    setResetting(true);
    setRemoveError(null);
    setError(null);
    setSavedSymbol(null);
    try {
      for (const item of list) {
        await removeSymbol.mutateAsync(item.symbol);
      }
      setConfirmReset(false);
    } catch {
      setRemoveError("Couldn't reset every symbol. Please retry.");
    } finally {
      setResetting(false);
    }
  };

  const canSubmit =
    !isDemo && !addSymbol.isPending && !resetting && draft.trim().length > 0;

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.canvas, { backgroundColor: ink.bgCanvas }]}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
      >
        <ScrollView
          contentContainerStyle={styles.page}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          {/* Back pill */}
          <PressScale
            haptic="selection"
            scaleTo={0.96}
            onPress={() => goBack(router)}
            accessibilityRole="button"
            accessibilityLabel="Back"
            containerStyle={styles.backContainer}
            style={[
              styles.back,
              { backgroundColor: ink.bgTile, borderColor: ink.hairline },
            ]}
          >
            <ArrowLeft size={17} color={ink.textSecondary} />
            <Text style={[styles.backLabel, { color: ink.textSecondary }]}>
              Back
            </Text>
          </PressScale>

          {/* Header + Luminous Daybook Hero Banner */}
          <MotionReveal delay={0}>
            <View style={styles.headerBlock}>
              <HeroHeadline>Watchlist</HeroHeadline>

              <View
                style={[styles.heroCard, { borderColor: tones.blue.border }]}
              >
                <Paper tone="blue" variant="waveA" />
                <View pointerEvents="none" style={styles.heroWatermark}>
                  <Sparkles
                    size={92}
                    color={tones.blue.ink}
                    strokeWidth={1.25}
                  />
                </View>

                <View style={styles.heroTopRow}>
                  <View style={styles.heroEyebrowRow}>
                    <View
                      style={[
                        styles.heroBadge,
                        {
                          backgroundColor: tones.blue.badgeBg,
                          borderColor: tones.blue.border,
                        },
                      ]}
                    >
                      <ListFilter
                        size={17}
                        color={tones.blue.badgeInk}
                        strokeWidth={2}
                      />
                    </View>
                    <Text
                      style={[
                        styles.heroEyebrow,
                        { color: tones.blue.badgeInk },
                      ]}
                    >
                      Alpaca watchlist
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.countPill,
                      {
                        backgroundColor: tones.blue.badgeBg,
                        borderColor: tones.blue.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.countText,
                        { color: tones.blue.badgeInk },
                      ]}
                    >
                      {list.length} / {MAX_SYMBOLS}
                    </Text>
                  </View>
                </View>

                <Text style={[styles.heroTitle, { color: tones.blue.ink }]}>
                  {list.length === 0 ? 'Default universe' : 'Your universe'}
                </Text>
                <Text style={[styles.heroSub, { color: tones.blue.muted }]}>
                  {subtitle}
                </Text>
              </View>
            </View>
          </MotionReveal>

          {/* Always-accessible Add Symbol card (no overflow clipping for suggestions) */}
          <MotionReveal delay={50}>
            <View
              style={[
                styles.addCard,
                { backgroundColor: ink.bgTile, borderColor: ink.hairline },
              ]}
            >
              <View style={styles.addHeader}>
                <View style={styles.addHeaderLeft}>
                  <IconSquircle
                    icon={Search}
                    color={tones.lavender.badgeInk}
                    bg={tones.lavender.start}
                    borderColor={tones.lavender.border}
                    size={36}
                    iconSize={17}
                    radius={11}
                  />
                  <Text style={[styles.cardTitle, { color: ink.textPrimary }]}>
                    Add symbol
                  </Text>
                </View>
                <View
                  style={[
                    styles.cardBadgePill,
                    {
                      backgroundColor: tones.blue.start,
                      borderColor: tones.blue.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.cardBadge,
                      { color: tones.blue.badgeInk },
                    ]}
                  >
                    Alpaca
                  </Text>
                </View>
              </View>

              {/* Equity / Option segmented selector (keeps exact radio accessibility labels) */}
              <View
                style={[
                  styles.segmentTrack,
                  {
                    backgroundColor: ink.bgTileInset,
                    borderColor: ink.hairline,
                  },
                ]}
              >
                {(['equity', 'option'] as WatchlistAssetClass[]).map((ac) => {
                  const active = assetClass === ac;
                  return (
                    <PressScale
                      key={ac}
                      haptic="selection"
                      scaleTo={0.97}
                      onPress={() => {
                        setAssetClass(ac);
                        setError(null);
                      }}
                      accessibilityRole="radio"
                      accessibilityLabel={`Track new symbols as ${ac}`}
                      accessibilityState={{ selected: active }}
                      containerStyle={styles.flex}
                      style={[
                        styles.segment,
                        active && styles.segmentActive,
                        active && {
                          backgroundColor: ink.bgTile,
                          borderColor: ink.borderStrong,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.segmentLabel,
                          active
                            ? styles.segmentLabelActive
                            : styles.segmentLabelIdle,
                          {
                            color: active ? ink.textPrimary : ink.textSecondary,
                          },
                        ]}
                      >
                        {ac === 'equity' ? 'Stocks & ETFs' : 'Options'}
                      </Text>
                    </PressScale>
                  );
                })}
              </View>

              {/* Input + Navy pill CTA row */}
              <View style={styles.inputRow}>
                <View
                  style={[
                    styles.inputWrap,
                    {
                      backgroundColor: ink.bgTileInset,
                      borderColor: focused ? ink.accentPrimary : ink.hairline,
                    },
                  ]}
                >
                  <Search size={17} color={ink.textTertiary} />
                  <TextInput
                    value={draft}
                    editable={!isDemo && !addSymbol.isPending && !resetting}
                    onFocus={() => {
                      setFocused(true);
                      if (draft.trim().length > 0) setShowSuggestions(true);
                    }}
                    onBlur={() => setFocused(false)}
                    onChangeText={(text) => {
                      setDraft(text);
                      setError(null);
                      setSavedSymbol(null);
                      setShowSuggestions(text.trim().length > 0);
                    }}
                    onSubmitEditing={() => commitSymbol(draft)}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    spellCheck={false}
                    returnKeyType="done"
                    maxLength={32}
                    placeholder="Ticker or company (e.g. NVDA)"
                    placeholderTextColor={ink.textTertiary}
                    accessibilityLabel="Enter ticker or company name to add to Alpaca watchlist"
                    style={[styles.input, { color: ink.textPrimary }]}
                  />
                  {draft.length > 0 ? (
                    <PressScale
                      haptic="selection"
                      scaleTo={0.9}
                      accessibilityRole="button"
                      accessibilityLabel="Clear symbol input"
                      onPress={() => {
                        setDraft('');
                        setError(null);
                        setShowSuggestions(false);
                      }}
                      style={styles.clearBtn}
                    >
                      <X size={16} color={ink.textTertiary} />
                    </PressScale>
                  ) : null}
                </View>

                <PressScale
                  haptic="medium"
                  scaleTo={0.96}
                  accessibilityRole="button"
                  accessibilityLabel={`Add ${draft.trim().toUpperCase() || 'symbol'} to watchlist`}
                  accessibilityState={{
                    disabled: !canSubmit,
                    busy: addSymbol.isPending,
                  }}
                  disabled={!canSubmit}
                  onPress={() => commitSymbol(draft)}
                  containerStyle={styles.shrink0}
                  style={[
                    styles.addBtn,
                    !canSubmit && styles.op40,
                    { backgroundColor: ink.cta },
                  ]}
                >
                  {addSymbol.isPending ? (
                    <ActivityIndicator size="small" color={ink.ctaLabel} />
                  ) : (
                    <Text style={[styles.addBtnLabel, { color: ink.ctaLabel }]}>
                      Add
                    </Text>
                  )}
                </PressScale>
              </View>

              {/* Live Alpaca search suggestions (plain map, never nested FlatList) */}
              {showSuggestions && draft.trim().length > 0 ? (
                <View
                  style={[
                    styles.suggestions,
                    {
                      backgroundColor: ink.bgTileInset,
                      borderColor: ink.hairline,
                    },
                  ]}
                >
                  {search.isLoading ? (
                    <View style={styles.suggestionStatus}>
                      <ActivityIndicator
                        size="small"
                        color={ink.textTertiary}
                      />
                      <Text
                        style={[styles.caption, { color: ink.textSecondary }]}
                      >
                        Searching Alpaca symbols…
                      </Text>
                    </View>
                  ) : hits.length > 0 ? (
                    hits.map((hit, i) => {
                      const alreadyAdded = items?.some(
                        (item) =>
                          item.symbol === hit.symbol &&
                          item.assetClass === assetClass,
                      );
                      return (
                        <Fragment key={hit.symbol}>
                          {i > 0 ? (
                            <View
                              style={[
                                styles.suggestionDivider,
                                { backgroundColor: ink.hairline },
                              ]}
                            />
                          ) : null}
                          <PressScale
                            haptic="selection"
                            scaleTo={0.985}
                            accessibilityRole="button"
                            accessibilityLabel={
                              alreadyAdded
                                ? `${hit.symbol} already on watchlist`
                                : `Add ${hit.symbol}, ${hit.name}`
                            }
                            disabled={alreadyAdded || addSymbol.isPending}
                            onPress={() => commitSymbol(hit.symbol)}
                            style={[
                              styles.suggestionRow,
                              alreadyAdded && styles.op55,
                            ]}
                          >
                            <CompanyLogo size={32} symbol={hit.symbol} />
                            <View style={styles.flex}>
                              <Text
                                style={[
                                  styles.symbolText,
                                  { color: ink.textPrimary },
                                ]}
                              >
                                {hit.symbol}
                              </Text>
                              <Text
                                numberOfLines={1}
                                style={[
                                  styles.caption,
                                  { color: ink.textSecondary },
                                ]}
                              >
                                {hit.name}
                              </Text>
                            </View>
                            {alreadyAdded ? (
                              <Check size={16} color={ink.mint} />
                            ) : (
                              <Plus size={16} color={ink.accentPrimary} />
                            )}
                          </PressScale>
                        </Fragment>
                      );
                    })
                  ) : (
                    <View style={styles.suggestionStatus}>
                      <Text
                        style={[styles.caption, { color: ink.textSecondary }]}
                      >
                        No matches — tap Add to try “
                        {draft.trim().toUpperCase()}” directly.
                      </Text>
                    </View>
                  )}
                </View>
              ) : null}

              {/* Demo / Error / Success feedback */}
              {isDemo ? (
                <View
                  style={[
                    styles.banner,
                    { backgroundColor: ink.warningSubtle },
                  ]}
                >
                  <Text style={[styles.bannerText, { color: ink.warning }]}>
                    {DEMO_DISABLED_REASON}
                  </Text>
                </View>
              ) : null}

              {error ? (
                <View
                  accessibilityLiveRegion="polite"
                  style={[styles.banner, { backgroundColor: ink.roseSubtle }]}
                >
                  <Text style={[styles.bannerText, { color: ink.rose }]}>
                    {error}
                  </Text>
                </View>
              ) : null}

              {savedSymbol ? (
                <MotionReveal key={savedId ?? savedSymbol}>
                  <View
                    accessibilityLiveRegion="polite"
                    style={[
                      styles.banner,
                      styles.bannerRow,
                      { backgroundColor: ink.mintSubtle },
                    ]}
                  >
                    <Check size={15} color={ink.mint} />
                    <Text style={[styles.bannerText, { color: ink.mint }]}>
                      {savedSymbol} added to your Alpaca watchlist
                    </Text>
                  </View>
                </MotionReveal>
              ) : null}

              <Text style={[styles.footnote, { color: ink.textTertiary }]}>
                {assetClass === 'option'
                  ? 'Enter the underlying ticker for long calls and puts. Availability depends on your Alpaca account.'
                  : 'Search by ticker or company name, or enter an exact US ticker and tap Add.'}
              </Text>
            </View>
          </MotionReveal>

          {/* Watched list */}
          {isLoading ? (
            <View
              style={[
                styles.groupCard,
                styles.pad,
                { backgroundColor: ink.bgTile, borderColor: ink.hairline },
              ]}
            >
              <Skeleton className="h-6 w-full" />
              <Skeleton className="h-6 w-5/6" />
              <Skeleton className="h-6 w-2/3" />
            </View>
          ) : isError ? (
            <View
              style={[
                styles.groupCard,
                styles.pad,
                { backgroundColor: ink.bgTile, borderColor: ink.hairline },
              ]}
            >
              <ErrorState
                title="Couldn't load the watchlist"
                description="The agent server isn't reachable. Try again in a moment."
                onRetry={() => refetch()}
              />
            </View>
          ) : list.length === 0 ? (
            <MotionReveal delay={100}>
              <View
                style={[
                  styles.groupCard,
                  styles.pad,
                  { backgroundColor: ink.bgTile, borderColor: ink.hairline },
                ]}
              >
                <Text style={[styles.cardTitle, { color: ink.textPrimary }]}>
                  Using Alpaca defaults
                </Text>
                <Text style={[styles.subtitle, { color: ink.textSecondary }]}>
                  Your custom list is empty, so the agent currently watches
                  these 10 US stocks &amp; ETFs. Tap any symbol below to
                  customize your list.
                </Text>
                <View style={styles.chipWrap}>
                  {ALPACA_DEFAULTS.map((sym) => (
                    <PressScale
                      key={sym}
                      haptic="selection"
                      scaleTo={0.95}
                      accessibilityRole="button"
                      accessibilityLabel={`Add ${sym} to watchlist`}
                      disabled={isDemo || addSymbol.isPending}
                      onPress={() => commitSymbol(sym)}
                      style={[
                        styles.defaultChip,
                        (isDemo || addSymbol.isPending) && styles.op50,
                        {
                          backgroundColor: tones.blue.start,
                          borderColor: tones.blue.border,
                        },
                      ]}
                    >
                      <Plus size={14} color={tones.blue.badgeInk} />
                      <Text
                        style={[
                          styles.defaultChipLabel,
                          { color: tones.blue.ink },
                        ]}
                      >
                        {sym}
                      </Text>
                    </PressScale>
                  ))}
                </View>
              </View>
            </MotionReveal>
          ) : (
            <MotionReveal delay={100}>
              <View style={styles.listSection}>
                <View style={styles.listHeaderRow}>
                  <Text
                    style={[styles.sectionLabel, { color: ink.textTertiary }]}
                  >
                    Tracking ({list.length})
                  </Text>
                  {!isDemo && !confirmReset ? (
                    <PressScale
                      haptic="selection"
                      scaleTo={0.96}
                      accessibilityRole="button"
                      accessibilityLabel="Reset to Alpaca default symbols"
                      onPress={() => setConfirmReset(true)}
                      style={styles.resetLink}
                    >
                      <RotateCcw size={13} color={ink.textSecondary} />
                      <Text
                        style={[
                          styles.resetLinkText,
                          { color: ink.textSecondary },
                        ]}
                      >
                        Reset to Alpaca defaults
                      </Text>
                    </PressScale>
                  ) : null}
                </View>

                {confirmReset ? (
                  <View
                    style={[
                      styles.confirmCard,
                      {
                        backgroundColor: ink.bgTile,
                        borderColor: ink.hairline,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.caption, { color: ink.textSecondary }]}
                    >
                      Remove your {list.length} custom{' '}
                      {list.length === 1 ? 'symbol' : 'symbols'} and return to
                      Alpaca’s 10 defaults ({ALPACA_DEFAULTS.slice(0, 4).join(', ')}
                      …)?
                    </Text>
                    <View style={styles.confirmActions}>
                      <PressScale
                        haptic="selection"
                        scaleTo={0.97}
                        accessibilityRole="button"
                        disabled={resetting}
                        onPress={() => setConfirmReset(false)}
                        containerStyle={styles.flex}
                        style={[
                          styles.confirmBtn,
                          {
                            backgroundColor: ink.bgTileInset,
                            borderColor: ink.hairline,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.confirmBtnLabel,
                            { color: ink.textPrimary },
                          ]}
                        >
                          Cancel
                        </Text>
                      </PressScale>
                      <PressScale
                        haptic="medium"
                        scaleTo={0.97}
                        accessibilityRole="button"
                        disabled={resetting}
                        onPress={() => void handleResetDefaults()}
                        containerStyle={styles.flex}
                        style={[
                          styles.confirmBtn,
                          resetting && styles.op60,
                          {
                            backgroundColor: ink.roseSubtle,
                            borderColor: ink.rose,
                          },
                        ]}
                      >
                        {resetting ? (
                          <ActivityIndicator size="small" color={ink.rose} />
                        ) : (
                          <Text
                            style={[
                              styles.confirmBtnLabel,
                              { color: ink.rose },
                            ]}
                          >
                            Reset list
                          </Text>
                        )}
                      </PressScale>
                    </View>
                  </View>
                ) : null}

                {removeError ? (
                  <View
                    accessibilityLiveRegion="polite"
                    style={[styles.banner, { backgroundColor: ink.roseSubtle }]}
                  >
                    <Text style={[styles.bannerText, { color: ink.rose }]}>
                      {removeError}
                    </Text>
                  </View>
                ) : null}

                <View
                  style={[
                    styles.groupCard,
                    { backgroundColor: ink.bgTile, borderColor: ink.hairline },
                  ]}
                >
                  {list.map((item, i) => {
                    const companyName = instrument(item.symbol).company?.name;
                    const removing =
                      removeSymbol.isPending &&
                      removeSymbol.variables === item.symbol;
                    const badgeTone =
                      item.assetClass === 'option'
                        ? tones.lavender
                        : tones.blue;
                    return (
                      <Fragment key={item.id}>
                        {i > 0 ? (
                          <View
                            style={[
                              styles.rowDivider,
                              { backgroundColor: ink.hairline },
                            ]}
                          />
                        ) : null}
                        <MotionReveal animate={item.id === savedId}>
                          <View style={styles.symbolRow}>
                            <CompanyLogo symbol={item.symbol} size={40} />
                            <View style={styles.flex}>
                              <View style={styles.symbolTop}>
                                <Text
                                  style={[
                                    styles.symbolText,
                                    { color: ink.textPrimary },
                                  ]}
                                >
                                  {item.symbol}
                                </Text>
                                <View
                                  style={[
                                    styles.classPill,
                                    {
                                      backgroundColor: badgeTone.start,
                                      borderColor: badgeTone.border,
                                    },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.classPillText,
                                      { color: badgeTone.badgeInk },
                                    ]}
                                  >
                                    {item.assetClass === 'option'
                                      ? 'Option'
                                      : 'Equity'}
                                  </Text>
                                </View>
                              </View>
                              <Text
                                numberOfLines={1}
                                style={[
                                  styles.caption,
                                  { color: ink.textSecondary },
                                ]}
                              >
                                {companyName ?? 'Alpaca US symbol'}
                              </Text>
                            </View>

                            {removing ? (
                              <View style={styles.removeBtn}>
                                <ActivityIndicator
                                  size="small"
                                  color={ink.textTertiary}
                                  accessibilityLabel={`Removing ${item.symbol}`}
                                />
                              </View>
                            ) : (
                              <PressScale
                                haptic="selection"
                                scaleTo={0.92}
                                disabled={isDemo || resetting}
                                onPress={() => handleRemove(item.symbol)}
                                accessibilityRole="button"
                                accessibilityLabel={`Remove ${item.symbol} from the watchlist`}
                                containerStyle={styles.shrink0}
                                style={[
                                  styles.removeBtn,
                                  (isDemo || resetting) && styles.op45,
                                  {
                                    backgroundColor: ink.bgTileInset,
                                    borderColor: ink.hairline,
                                  },
                                ]}
                              >
                                <X size={16} color={ink.textSecondary} />
                              </PressScale>
                            )}
                          </View>
                        </MotionReveal>
                      </Fragment>
                    );
                  })}
                </View>
              </View>
            </MotionReveal>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1 },
  flex: { flex: 1, minWidth: 0 },
  shrink0: { flexShrink: 0 },
  page: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 120,
    gap: 18,
  },
  backContainer: {
    alignSelf: 'flex-start',
  },
  back: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  backLabel: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '500',
  },
  headerBlock: {
    gap: 16,
  },
  heroCard: {
    overflow: 'hidden',
    position: 'relative',
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 8,
  },
  heroWatermark: {
    position: 'absolute',
    right: -14,
    bottom: -18,
    opacity: 0.08,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  heroEyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroEyebrow: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  heroTitle: {
    fontFamily: 'Newsreader',
    fontSize: 27,
    lineHeight: 33,
    letterSpacing: -0.6,
  },
  heroSub: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 20,
    maxWidth: '88%',
  },
  countPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  countText: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  subtitle: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 20,
  },
  addCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
    gap: 14,
  },
  addHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  addHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cardTitle: {
    fontFamily: 'Figtree',
    fontSize: 16,
    fontWeight: '600',
  },
  cardBadgePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  cardBadge: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
  },
  segmentTrack: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segment: {
    minHeight: 42,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  segmentActive: {
    borderWidth: 1,
  },
  segmentLabelActive: {
    fontWeight: '600',
  },
  segmentLabelIdle: {
    fontWeight: '500',
  },
  segmentLabel: {
    fontFamily: 'Figtree',
    fontSize: 13,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  inputWrap: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    borderRadius: 999,
    borderWidth: 1,
    paddingLeft: 16,
    paddingRight: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    paddingVertical: 0,
  },
  clearBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtn: {
    minHeight: 48,
    minWidth: 84,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  addBtnLabel: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
  },
  suggestions: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  suggestionRow: {
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  suggestionDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 58,
  },
  suggestionStatus: {
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  banner: {
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  bannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bannerText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 18,
  },
  footnote: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 17,
  },
  listSection: { gap: 10 },
  listHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
    gap: 8,
  },
  sectionLabel: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  resetLink: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 6,
  },
  resetLinkText: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
  },
  confirmCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 10,
  },
  confirmBtn: {
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  confirmBtnLabel: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
  },
  groupCard: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  pad: {
    padding: 18,
    gap: 12,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  defaultChip: {
    minHeight: 44,
    paddingHorizontal: 15,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  defaultChipLabel: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  symbolRow: {
    minHeight: 68,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 70,
  },
  symbolTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  symbolText: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  classPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  classPillText: {
    fontFamily: 'Figtree',
    fontSize: 11,
    fontWeight: '600',
  },
  removeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  op40: { opacity: 0.4 },
  op45: { opacity: 0.45 },
  op50: { opacity: 0.5 },
  op55: { opacity: 0.55 },
  op60: { opacity: 0.6 },
  caption: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
  },
});
