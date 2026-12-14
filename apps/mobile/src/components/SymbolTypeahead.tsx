/**
 * SymbolTypeahead — the mobile ticker-add input.
 *
 * Owns the combobox state (`useTickerCombobox`) and renders the text
 * field, the Add button, and the suggestion list as one self-contained
 * unit. It knows nothing about watchlist validation or the add mutation —
 * it only hands a committed string upward via `onCommitSymbol`, whether
 * that string came from picking a suggestion or from typing an exact
 * ticker and submitting without ever opening the dropdown. The caller
 * decides whether that string is valid, runs the mutation, and — only
 * once it actually succeeds — clears this component by changing its
 * `key`, which remounts it with a fresh, empty combobox. That mirrors the
 * desktop rule: don't clear what the user typed until we know it worked.
 */

import { TextInput, View } from 'react-native';

import { BentoCTA } from '@/components/bento';
import { useTickerCombobox } from '@/hooks/useTickerCombobox';

import { SymbolResultsList } from './SymbolResultsList';

export function SymbolTypeahead({
  onCommitSymbol,
  isPending = false,
  action = 'Add',
}: {
  onCommitSymbol: (symbol: string) => void;
  isPending?: boolean;
  action?: 'Add' | 'Run';
}) {
  const { query, setQuery, open, close, hits } = useTickerCombobox(8);

  /** Fires for both a dropdown pick and the type-exact-ticker fallback. */
  const commit = (raw: string) => {
    const value = raw.trim().toUpperCase();
    if (!value || isPending) return;
    setQuery(value);
    close();
    onCommitSymbol(value);
  };

  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        <TextInput
          value={query}
          editable={!isPending}
          onChangeText={setQuery}
          onSubmitEditing={() => commit(query)}
          autoCorrect={false}
          maxLength={40}
          placeholder="Search ticker or company"
          accessibilityLabel={
            action === 'Add'
              ? 'Search for a ticker or company to add to the watchlist'
              : 'Search for a ticker to run the council'
          }
          className="min-h-[50px] flex-1 rounded-full border border-hairline px-3 text-[15px] text-text-primary dark:border-hairline-dark dark:text-text-primary-dark"
          style={{ fontVariant: ['tabular-nums'] }}
        />
        <View className="w-24">
          <BentoCTA
            label={isPending ? (action === 'Add' ? 'Adding…' : 'Starting…') : action}
            onPress={() => commit(query)}
            disabled={isPending || query.trim().length === 0}
            accessibilityLabel={
              action === 'Run'
                ? `Run the agent council on ${query.trim()}`
                : `Add ${query.trim().toUpperCase() || 'symbol'} to the watchlist`
            }
          />
        </View>
      </View>
      {open && hits.length > 0 ? (
        <SymbolResultsList hits={hits} onSelect={(hit) => commit(hit.symbol)} />
      ) : null}
    </View>
  );
}
