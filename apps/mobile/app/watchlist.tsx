import { goBack } from '@/lib/navigation';
import { MotionReveal } from '@/components/MotionReveal';
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
import { Paper } from '@/components/daybook/Paper';
// Watchlist — the symbols the agent tracks for this user.
//
// The daily council runs over this list (or the default 10 names when
// it's empty). A symbol is tracked as an equity/ETF setup or an options
// one (Phase A: long calls/puts only, still gated by ALLOW_OPTIONS
// server-side — this toggle is a preference, not a bypass) — the ticker
// itself is always the underlying either way.

import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import type { WatchlistAssetClass } from '@app/shared-types';
import { ApiError } from '@/lib/api';
import { EmptyState, ErrorState, Skeleton, cn } from '@app/ui';

import { HeroHeadline, HeroSub, Tile, TileLabel } from '@/components/bento';
import { SymbolTypeahead } from '@/components/SymbolTypeahead';
import {
  useAddWatchlistSymbol,
  useRemoveWatchlistSymbol,
  useWatchlist,
} from '@/hooks/useWatchlist';

const SYMBOL_PATTERN = /^[A-Z][A-Z0-9.-]{0,9}$/;

export default function WatchlistScreen() {
  const router = useRouter();
  const { data: items, isLoading, isError, refetch } = useWatchlist();
  const addSymbol = useAddWatchlistSymbol();
  const removeSymbol = useRemoveWatchlistSymbol();

  // Bumped on a successful add to remount SymbolTypeahead with a fresh,
  // empty combobox — the uncontrolled-input equivalent of the old
  // `setDraft('')`. It only bumps in `onSuccess`, so a failed add leaves
  // the attempted text in place next to the error, same as before.
  const [addKey, setAddKey] = useState(0);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [assetClass, setAssetClass] = useState<WatchlistAssetClass>('equity');

  // Shared by both the dropdown-select path and the type-exact-ticker
  // fallback (SymbolTypeahead calls this for either) — one validate +
  // mutate + success/error handler, not two copies of it.
  const commitSymbol = (raw: string) => {
    if (addSymbol.isPending) return;
    setSavedId(null);
    const symbol = raw.trim().toUpperCase();
    if (!SYMBOL_PATTERN.test(symbol)) {
      setError(`"${symbol}" isn't a valid US stock/ETF ticker.`);
      return;
    }
    if (items?.some((item) => item.symbol === symbol && item.assetClass === assetClass)) {
      setError(`${symbol} is already on your watchlist.`);
      return;
    }
    setError(null);
    addSymbol.mutate(
      { symbol, assetClass },
      {
        onSuccess: (saved) => {
          setSavedId(saved.id);
          setAddKey((k) => k + 1);
        },
        onError: (err) => {
          const detail =
            err instanceof ApiError && typeof (err.body as { detail?: string })?.detail === 'string'
              ? (err.body as { detail: string }).detail
              : "Couldn't add the symbol - try again.";
          setError(detail);
        },
      },
    );
  };

  const savedItem = items?.find((item) => item.id === savedId);
  const list = savedItem ? [savedItem, ...(items ?? []).filter((item) => item.id !== savedId)] : (items ?? []);

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <ScrollView
        contentContainerClassName="px-5 pb-16 pt-4 gap-4"
        keyboardShouldPersistTaps="handled"
      >
        <Pressable
          onPress={() => goBack(router)}
          accessibilityRole="button"
          accessibilityLabel="Back"
          className="min-h-[44px] justify-center"
        >
          <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
            ← Back
          </Text>
        </Pressable>

        <View>
          <HeroHeadline>Watchlist</HeroHeadline>
          <HeroSub>
            {list.length > 0
              ? `The agent evaluates these ${list.length} name${list.length === 1 ? '' : 's'} every trading day.`
              : 'Your agent follows its default watchlist until you add a symbol.'}
          </HeroSub>
        </View>

        <Tile className="gap-3 overflow-hidden">
          <Paper tone="cyan" />
          <TileLabel>Add a symbol</TileLabel>
          <View className="flex-row gap-2">
            {(['equity', 'option'] as WatchlistAssetClass[]).map((ac) => (
              <Pressable
                key={ac}
                onPress={() => setAssetClass(ac)}
                accessibilityRole="radio"
                accessibilityLabel={`Track new symbols as ${ac}`}
                accessibilityState={{ selected: assetClass === ac }}
                className={cn(
                  'min-h-[44px] flex-1 items-center justify-center rounded-full border px-3 py-1.5',
                  assetClass === ac
                    ? 'border-cta bg-cta/10 dark:border-cta-dark dark:bg-cta-dark/10'
                    : 'border-hairline dark:border-hairline-dark',
                )}
              >
                <Text
                  className={cn(
                    'text-[14px] font-semibold',
                    assetClass === ac
                      ? 'text-cta dark:text-cta-dark'
                      : 'text-text-secondary dark:text-text-secondary-dark',
                  )}
                >
                  {ac}
                </Text>
              </Pressable>
            ))}
          </View>
          <SymbolTypeahead
            key={addKey}
            onCommitSymbol={commitSymbol}
            isPending={addSymbol.isPending}
          />
          {savedItem ? (
            <MotionReveal key={savedItem.id}>
              <Text accessibilityLiveRegion="polite" className="text-[14px] font-semibold text-cta dark:text-cta-dark">
                ✓ {savedItem.symbol} saved
              </Text>
            </MotionReveal>
          ) : null}
          {error != null && (
            <Text className="font-sans text-[13px] text-rose dark:text-rose-dark">{error}</Text>
          )}
          <Text className="font-sans text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
            {assetClass === 'option'
              ? 'Use the underlying ticker for long calls and puts. Availability depends on your account.'
              : 'Search US stocks and ETFs by ticker or company name.'}
          </Text>
        </Tile>

        {isLoading ? (
          <Tile className="gap-3">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-2/3" />
          </Tile>
        ) : isError ? (
          <Tile>
            <ErrorState
              title="Couldn't load the watchlist"
              description="The agent server isn't reachable. Try again in a moment."
              onRetry={() => refetch()}
            />
          </Tile>
        ) : list.length === 0 ? (
          <Tile>
            <EmptyState
              title="No symbols yet"
              description="Add the names you want the agent to track. Until then it watches its default list (SPY, QQQ, AAPL, …)."
            />
          </Tile>
        ) : (
          list.map((item) => (
            <MotionReveal key={item.id} animate={item.id === savedId}>
            <Tile className="flex-row flex-wrap items-center justify-between gap-2">
              <CompanyLogo symbol={item.symbol} size={38} />
              <View>
                <Text
                  className="font-sans text-[15px] font-medium text-text-primary dark:text-text-primary-dark"
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {item.symbol}
                </Text>
                <Text className="font-sans text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
                  {item.assetClass}
                </Text>
              </View>
              {removeSymbol.isPending && removeSymbol.variables === item.symbol ? (
                <ActivityIndicator accessibilityLabel={`Removing ${item.symbol}`} />
              ) : (
                <Pressable
                  onPress={() => removeSymbol.mutate(item.symbol)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${item.symbol} from the watchlist`}
                  className={cn(
                    'min-h-[44px] min-w-[44px] items-center justify-center rounded-full',
                    'border border-hairline dark:border-hairline-dark',
                  )}
                >
                  <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
                    ✕
                  </Text>
                </Pressable>
              )}
            </Tile>
            </MotionReveal>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
