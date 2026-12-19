import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  Check,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { WatchlistAssetClass } from '@app/shared-types';
import { ErrorState, Skeleton } from '@app/ui';

import { HeroHeadline } from '@/components/bento';
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
import { instrument } from '@/components/daybook/companies';
import { useInk } from '@/components/daybook/style';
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
    if (items?.some((item) => item.symbol === symbol && item.assetClass === assetClass)) {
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

  const canSubmit = !isDemo && !addSymbol.isPending && !resetting && draft.trim().length > 0;

  return (
    <SafeAreaView edges={['top']} style={[styles.canvas, { backgroundColor: ink.bgCanvas }]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
      >
        <ScrollView
          contentContainerStyle={styles.page}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {/* Header */}
          <Pressable
            onPress={() => goBack(router)}
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={({ pressed }) => [styles.back, { opacity: pressed ? 0.65 : 1 }]}
          >
            <ArrowLeft size={17} color={ink.textSecondary} />
            <Text style={[styles.backLabel, { color: ink.textSecondary }]}>Back</Text>
          </Pressable>

          <View style={styles.headerBlock}>
            <View style={styles.titleRow}>
              <HeroHeadline>Watchlist</HeroHeadline>
              <View
                style={[
                  styles.countPill,
                  { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
                ]}
              >
                <Text style={[styles.countText, { color: ink.textSecondary }]}>
                  {list.length} / {MAX_SYMBOLS}
                </Text>
              </View>
            </View>
            <Text style={[styles.subtitle, { color: ink.textSecondary }]}>{subtitle}</Text>
          </View>

          {/* Always-accessible Add Symbol card (no overflow clipping for suggestions) */}
          <View
            style={[
              styles.addCard,
              { backgroundColor: ink.bgTile, borderColor: ink.hairline },
            ]}
          >
            <View style={styles.addHeader}>
              <Text style={[styles.cardTitle, { color: ink.textPrimary }]}>Add symbol</Text>
              <Text style={[styles.cardBadge, { color: ink.accentText }]}>Alpaca</Text>
            </View>

            {/* Equity / Option segmented selector */}
            <View
              style={[
                styles.segmentTrack,
                { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
              ]}
            >
              {(['equity', 'option'] as WatchlistAssetClass[]).map((ac) => {
                const active = assetClass === ac;
                return (
                  <Pressable
                    key={ac}
                    onPress={() => {
                      setAssetClass(ac);
                      setError(null);
                    }}
                    accessibilityRole="radio"
                    accessibilityLabel={`Track new symbols as ${ac}`}
                    accessibilityState={{ selected: active }}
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
                        active ? styles.segmentLabelActive : styles.segmentLabelIdle,
                        { color: active ? ink.textPrimary : ink.textSecondary },
                      ]}
                    >
                      {ac === 'equity' ? 'Stocks & ETFs' : 'Options'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Input + Add button row */}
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
                  <Pressable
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
                  </Pressable>
                ) : null}
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Add ${draft.trim().toUpperCase() || 'symbol'} to watchlist`}
                accessibilityState={{ disabled: !canSubmit, busy: addSymbol.isPending }}
                disabled={!canSubmit}
                onPress={() => commitSymbol(draft)}
                style={({ pressed }) => [
                  styles.addBtn,
                  {
                    backgroundColor: ink.cta,
                    opacity: !canSubmit ? 0.4 : pressed ? 0.85 : 1,
                  },
                ]}
              >
                {addSymbol.isPending ? (
                  <ActivityIndicator size="small" color={ink.ctaLabel} />
                ) : (
                  <Text style={[styles.addBtnLabel, { color: ink.ctaLabel }]}>Add</Text>
                )}
              </Pressable>
            </View>

            {/* Live Alpaca search suggestions (plain map, never nested FlatList) */}
            {showSuggestions && draft.trim().length > 0 ? (
              <View
                style={[
                  styles.suggestions,
                  { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
                ]}
              >
                {search.isLoading ? (
                  <View style={styles.suggestionStatus}>
                    <ActivityIndicator size="small" color={ink.textTertiary} />
                    <Text style={[styles.caption, { color: ink.textSecondary }]}>
                      Searching Alpaca symbols…
                    </Text>
                  </View>
                ) : hits.length > 0 ? (
                  hits.map((hit, i) => {
                    const alreadyAdded = items?.some(
                      (item) => item.symbol === hit.symbol && item.assetClass === assetClass,
                    );
                    return (
                      <Pressable
                        key={hit.symbol}
                        accessibilityRole="button"
                        accessibilityLabel={
                          alreadyAdded
                            ? `${hit.symbol} already on watchlist`
                            : `Add ${hit.symbol}, ${hit.name}`
                        }
                        disabled={alreadyAdded || addSymbol.isPending}
                        onPress={() => commitSymbol(hit.symbol)}
                        style={({ pressed }) => [
                          styles.suggestionRow,
                          i > 0 && {
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderTopColor: ink.hairline,
                          },
                          {
                            opacity: alreadyAdded ? 0.55 : pressed ? 0.72 : 1,
                          },
                        ]}
                      >
                        <CompanyLogo size={30} symbol={hit.symbol} />
                        <View style={styles.flex}>
                          <Text style={[styles.symbolText, { color: ink.textPrimary }]}>
                            {hit.symbol}
                          </Text>
                          <Text
                            numberOfLines={1}
                            style={[styles.caption, { color: ink.textSecondary }]}
                          >
                            {hit.name}
                          </Text>
                        </View>
                        {alreadyAdded ? (
                          <Check size={16} color={ink.mint} />
                        ) : (
                          <Plus size={16} color={ink.accentPrimary} />
                        )}
                      </Pressable>
                    );
                  })
                ) : (
                  <View style={styles.suggestionStatus}>
                    <Text style={[styles.caption, { color: ink.textSecondary }]}>
                      No matches — tap Add to try “{draft.trim().toUpperCase()}” directly.
                    </Text>
                  </View>
                )}
              </View>
            ) : null}

            {/* Demo / Error / Success feedback */}
            {isDemo ? (
              <View style={[styles.banner, { backgroundColor: ink.warningSubtle }]}>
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
                <Text style={[styles.bannerText, { color: ink.rose }]}>{error}</Text>
              </View>
            ) : null}

            {savedSymbol ? (
              <MotionReveal key={savedId ?? savedSymbol}>
                <View
                  accessibilityLiveRegion="polite"
                  style={[styles.banner, styles.bannerRow, { backgroundColor: ink.mintSubtle }]}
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
                Your custom list is empty, so the agent currently watches these 10 US stocks &amp;
                ETFs. Tap any symbol below to customize your list.
              </Text>
              <View style={styles.chipWrap}>
                {ALPACA_DEFAULTS.map((sym) => (
                  <Pressable
                    key={sym}
                    accessibilityRole="button"
                    accessibilityLabel={`Add ${sym} to watchlist`}
                    disabled={isDemo || addSymbol.isPending}
                    onPress={() => commitSymbol(sym)}
                    style={({ pressed }) => [
                      styles.defaultChip,
                      {
                        backgroundColor: ink.bgTileInset,
                        borderColor: ink.hairline,
                        opacity: isDemo || addSymbol.isPending ? 0.5 : pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Plus size={13} color={ink.accentPrimary} />
                    <Text style={[styles.defaultChipLabel, { color: ink.textPrimary }]}>{sym}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            <View style={styles.listSection}>
              <View style={styles.listHeaderRow}>
                <Text style={[styles.sectionLabel, { color: ink.textTertiary }]}>
                  Tracking ({list.length})
                </Text>
                {!isDemo && !confirmReset ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Reset to Alpaca default symbols"
                    onPress={() => setConfirmReset(true)}
                    style={({ pressed }) => [
                      styles.resetLink,
                      { opacity: pressed ? 0.65 : 1 },
                    ]}
                  >
                    <RotateCcw size={13} color={ink.textSecondary} />
                    <Text style={[styles.resetLinkText, { color: ink.textSecondary }]}>
                      Reset to Alpaca defaults
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {confirmReset ? (
                <View
                  style={[
                    styles.confirmCard,
                    { backgroundColor: ink.bgTile, borderColor: ink.hairline },
                  ]}
                >
                  <Text style={[styles.caption, { color: ink.textSecondary }]}>
                    Remove your {list.length} custom {list.length === 1 ? 'symbol' : 'symbols'} and
                    return to Alpaca’s 10 defaults ({ALPACA_DEFAULTS.slice(0, 4).join(', ')}…)?
                  </Text>
                  <View style={styles.confirmActions}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={resetting}
                      onPress={() => setConfirmReset(false)}
                      style={({ pressed }) => [
                        styles.confirmBtn,
                        {
                          backgroundColor: ink.bgTileInset,
                          borderColor: ink.hairline,
                          opacity: pressed ? 0.75 : 1,
                        },
                      ]}
                    >
                      <Text style={[styles.confirmBtnLabel, { color: ink.textPrimary }]}>
                        Cancel
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={resetting}
                      onPress={() => void handleResetDefaults()}
                      style={({ pressed }) => [
                        styles.confirmBtn,
                        {
                          backgroundColor: ink.roseSubtle,
                          borderColor: ink.rose,
                          opacity: resetting ? 0.6 : pressed ? 0.8 : 1,
                        },
                      ]}
                    >
                      {resetting ? (
                        <ActivityIndicator size="small" color={ink.rose} />
                      ) : (
                        <Text style={[styles.confirmBtnLabel, { color: ink.rose }]}>
                          Reset list
                        </Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              ) : null}

              {removeError ? (
                <View
                  accessibilityLiveRegion="polite"
                  style={[styles.banner, { backgroundColor: ink.roseSubtle }]}
                >
                  <Text style={[styles.bannerText, { color: ink.rose }]}>{removeError}</Text>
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
                    removeSymbol.isPending && removeSymbol.variables === item.symbol;
                  return (
                    <MotionReveal key={item.id} animate={item.id === savedId}>
                      <View
                        style={[
                          styles.symbolRow,
                          i > 0 && {
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderTopColor: ink.hairline,
                          },
                        ]}
                      >
                        <CompanyLogo symbol={item.symbol} size={38} />
                        <View style={styles.flex}>
                          <View style={styles.symbolTop}>
                            <Text style={[styles.symbolText, { color: ink.textPrimary }]}>
                              {item.symbol}
                            </Text>
                            <View
                              style={[
                                styles.classPill,
                                { backgroundColor: ink.bgTileInset },
                              ]}
                            >
                              <Text
                                style={[styles.classPillText, { color: ink.textSecondary }]}
                              >
                                {item.assetClass === 'option' ? 'Option' : 'Equity'}
                              </Text>
                            </View>
                          </View>
                          <Text
                            numberOfLines={1}
                            style={[styles.caption, { color: ink.textSecondary }]}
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
                          <Pressable
                            disabled={isDemo || resetting}
                            onPress={() => handleRemove(item.symbol)}
                            accessibilityRole="button"
                            accessibilityLabel={`Remove ${item.symbol} from the watchlist`}
                            style={({ pressed }) => [
                              styles.removeBtn,
                              {
                                backgroundColor: pressed ? ink.roseSubtle : ink.bgTileInset,
                                borderColor: ink.hairline,
                                opacity: isDemo || resetting ? 0.45 : 1,
                              },
                            ]}
                          >
                            <X size={16} color={ink.textSecondary} />
                          </Pressable>
                        )}
                      </View>
                    </MotionReveal>
                  );
                })}
              </View>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1 },
  flex: { flex: 1, minWidth: 0 },
  page: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 72,
    gap: 16,
  },
  back: {
    alignSelf: 'flex-start',
    minHeight: 44,
    paddingRight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  backLabel: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '500',
  },
  headerBlock: { gap: 4 },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  countPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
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
    padding: 16,
    gap: 12,
  },
  addHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardTitle: {
    fontFamily: 'Figtree',
    fontSize: 16,
    fontWeight: '600',
  },
  cardBadge: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
  },
  segmentTrack: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  segment: {
    flex: 1,
    minHeight: 44,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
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
    gap: 8,
  },
  inputWrap: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 4,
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
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtn: {
    minHeight: 48,
    minWidth: 78,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  addBtnLabel: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
  },
  suggestions: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  suggestionRow: {
    minHeight: 52,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  suggestionStatus: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  banner: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  bannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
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
  listSection: { gap: 8 },
  listHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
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
    paddingHorizontal: 4,
  },
  resetLinkText: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
  },
  confirmCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 8,
  },
  confirmBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtnLabel: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
  },
  groupCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  pad: {
    padding: 16,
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
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  defaultChipLabel: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  symbolRow: {
    minHeight: 64,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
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
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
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
    alignItems: 'center',
    justifyContent: 'center',
  },
  caption: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
  },
});
