import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { request } from '@/lib/api';
import { Action, StyledText, Panel, label, type Report } from './OperationsShared';
import { type, useInk } from './style';

const MIN_NOTE = 10;

export function OperationsSafety({ d, refresh }: { d: Report; refresh: () => void }) {
  const ink = useInk();
  const s = d.safety;
  const [pending, setPending] = useState<string>();
  const [note, setNote] = useState('');
  const pause = useMutation({
    mutationFn: ({ key, paused }: { key: string; paused: boolean }) =>
      request('/api/v1/admin/operations/buys/' + encodeURIComponent(key) + '?paused=' + paused, {
        method: 'PUT',
      }),
    onSettled: () => {
      setPending(undefined);
      refresh();
    },
  });
  const reset = useMutation({
    mutationFn: () =>
      request('/api/v1/circuit-breaker/reset', { method: 'POST', body: { note: note.trim() } }),
    onSuccess: () => {
      setPending(undefined);
      setNote('');
      refresh();
    },
  });
  const ready = note.trim().length >= MIN_NOTE;
  const b = s?.breaker;
  return (
    <Panel title="Safety" data={s}>
      {s && b && (
        <>
          <StyledText strong>
            Trading: {s.trading.mode ?? 'unavailable'}
            {s.trading.locked ? ' (locked by deployment)' : ''} · source{' '}
            {s.trading.source ?? 'unavailable'}
          </StyledText>
          <StyledText strong>
            Your circuit breaker: {b.halted ? 'HALTED' : 'not halted'}
            {b.halted && b.reason ? ' · ' + b.reason : ''}
          </StyledText>
          <StyledText>Halted accounts (all users): {b.haltedAccounts}</StyledText>
          {b.lastReset && (
            <StyledText>
              Last reset {new Date(b.lastReset.at).toLocaleString()} by{' '}
              {b.lastReset.by ?? 'unknown'}: {b.lastReset.note}
            </StyledText>
          )}
          {b.halted && (
            <View style={styles.reset}>
              <StyledText>
                Clearing the halt allows new buys again. It does not change trading mode or broker
                consent.
              </StyledText>
              <TextInput
                accessibilityLabel="Reset note"
                value={note}
                onChangeText={setNote}
                placeholder={`Why is this safe? (${MIN_NOTE}+ characters)`}
                placeholderTextColor={ink.textSecondary}
                style={[
                  type.label,
                  styles.note,
                  { color: ink.textPrimary, backgroundColor: ink.bgTile },
                ]}
              />
              {pending === 'reset' ? (
                <>
                  <Action
                    tone="danger"
                    text="Confirm reset"
                    disabled={!ready || reset.isPending}
                    onPress={() => reset.mutate()}
                  />
                  <Action text="Cancel" onPress={() => setPending(undefined)} />
                </>
              ) : (
                <Action
                  text="Reset circuit breaker"
                  disabled={!ready}
                  onPress={() => setPending('reset')}
                />
              )}
              {reset.isError && (
                <StyledText>Reset failed. Nothing was changed; refresh to verify.</StyledText>
              )}
            </View>
          )}
          <StyledText strong>
            Automatic approvals: {s.autoApprove.enabled ? 'enabled' : 'off'} · busiest user{' '}
            {s.autoApprove.todayBusiestUser}
            {s.autoApprove.maxPerUserPerDay == null ? '' : ` of ${s.autoApprove.maxPerUserPerDay}`} today (
            {s.autoApprove.todayTotal} in total, UTC day)
          </StyledText>
          <StyledText>
            Buy pauses: new Alpaca equity buys only; open orders and exits stay active.
          </StyledText>
          {Object.entries(s.buyPauses).map(([key, paused]) => {
            const text = (paused ? 'Resume ' : 'Pause ') + label(key);
            return (
              <View key={key} style={styles.pause}>
                <StyledText strong>
                  {label(key)}: {paused ? 'buys paused' : 'buys active'}
                </StyledText>
                <Action
                  text={pending === key ? 'Confirm: ' + text : text}
                  disabled={pause.isPending}
                  onPress={() =>
                    pending === key ? pause.mutate({ key, paused: !paused }) : setPending(key)
                  }
                />
                {pending === key && <Action text="Cancel" onPress={() => setPending(undefined)} />}
              </View>
            );
          })}
          {pause.isError && (
            <StyledText>Pause update failed. Refresh to verify the saved state.</StyledText>
          )}
        </>
      )}
    </Panel>
  );
}

const styles = StyleSheet.create({
  reset: { gap: 6 },
  note: { minHeight: 44, borderRadius: 14, paddingHorizontal: 12 },
  pause: { gap: 5 },
});
