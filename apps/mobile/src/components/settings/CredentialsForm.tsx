import { useState } from 'react';
import { Linking, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@app/ui';
import { useInk } from '@/components/daybook/style';
import { detailFromError } from '@/components/settings/errors';
import { useConnectWithCredentials, type BrokerCatalogEntry } from '@/hooks/useBrokerConnections';

/** Pasted credentials for a broker without a sign-in page. Held only in this
 * form, sent once, and cleared on success. */
export function CredentialsForm({
  entry,
  onConnected,
}: {
  entry: BrokerCatalogEntry;
  onConnected?: () => void;
}) {
  const ink = useInk();
  const fields = entry.fields ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const connect = useConnectWithCredentials(entry.connectPath ?? '');
  const missing = fields.some((f) => f.required && !values[f.name]?.trim());
  const helpUrl = fields[0]?.helpUrl;

  return (
    <View className="gap-3">
      {fields.map((f) => (
        <View key={f.name} className="gap-1">
          <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
            {f.label}
            {f.required ? '' : ' (optional)'}
          </Text>
          <TextInput
            accessibilityLabel={`${entry.name} ${f.label}`}
            testID={`${entry.id}-${f.name}`}
            value={values[f.name] ?? ''}
            onChangeText={(text) => setValues((v) => ({ ...v, [f.name]: text }))}
            secureTextEntry={f.secret}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            className="font-sans text-[16px] text-text-primary dark:text-text-primary-dark"
            style={[styles.input, { borderColor: ink.hairline, backgroundColor: ink.bgTileInset }]}
          />
        </View>
      ))}
      <Button
        label={connect.isPending ? 'Checking with the broker…' : `Connect ${entry.name}`}
        onPress={() =>
          connect.mutate(values, {
            onSuccess: () => {
              setValues({});
              onConnected?.();
            },
          })
        }
        disabled={missing || connect.isPending}
        fullWidth
        accessibilityLabel={`Connect ${entry.name}`}
        testID={`connect-${entry.id}`}
      />
      {helpUrl ? (
        <Button
          label={`Get these from ${entry.name}`}
          variant="secondary"
          onPress={() => void Linking.openURL(helpUrl)}
          fullWidth
          accessibilityLabel={`Open the ${entry.name} credentials page`}
        />
      ) : null}
      {connect.isError ? (
        <Text
          accessibilityLiveRegion="polite"
          className="font-sans text-[14px] leading-[21px] text-danger dark:text-danger-dark"
        >
          {detailFromError(connect.error, `Couldn't connect ${entry.name}.`)}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 44, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1 },
});
