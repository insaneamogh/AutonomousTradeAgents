import { useState } from 'react';
import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import { useInk } from './style';
import { instrument } from './companies';

// White-only marks need their own contrasting field in both themes.
const reversed = new Set([
  'BA',
  'DIS',
  'IBM',
  'MS',
  'RBLX',
  'PLTR',
  'UBER',
  'V',
  'AMD',
  'AAPL',
  'TSLA',
]);
const mark = {
  white: '#FFFFFF',
  dark: '#1B1B1F',
  red: '#D92735',
};
export function CompanyLogo({ symbol, size = 40 }: { symbol: string; size?: number }) {
  const { ticker, company } = instrument(symbol);
  const [failed, setFailed] = useState('');
  const ink = useInk();
  const available = !!company && failed !== ticker;
  const field = ticker === 'TSLA' ? mark.red : reversed.has(ticker) ? mark.dark : mark.white;
  const initials = ticker.split(':').pop()?.slice(0, 2);
  return (
    <View
      accessible={false}
      style={[
        styles.logo,
        {
          height: size,
          width: size,
          borderRadius: size * 0.36,
          backgroundColor: available ? field : ink.bgTileInset,
          borderColor: ink.hairline,
        },
      ]}
    >
      {available && company ? (
        <Image
          accessible={false}
          source={company.source as number}
          contentFit="contain"
          cachePolicy="memory-disk"
          recyclingKey={ticker}
          style={{ height: size * 0.7, width: size * 0.7 }}
          onError={() => setFailed(ticker)}
        />
      ) : (
        <Text
          style={[
            styles.initials,
            { fontSize: size * 0.36, color: ink.textPrimary, lineHeight: Math.round(size * 0.48) },
          ]}
        >
          {initials}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  logo: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    flexShrink: 0,
  },
  initials: { fontFamily: 'Figtree' },
});
