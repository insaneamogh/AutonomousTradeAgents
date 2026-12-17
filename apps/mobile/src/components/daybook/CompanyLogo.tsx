import { useState } from 'react';
import { Image } from 'expo-image';
import { Text, View } from 'react-native';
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
  tint: '#E7EBFF',
  border: '#14143912',
  text: '#294BBD',
};
export function CompanyLogo({ symbol, size = 40 }: { symbol: string; size?: number }) {
  const { ticker, company } = instrument(symbol);
  const [failed, setFailed] = useState('');
  const field = ticker === 'TSLA' ? mark.red : reversed.has(ticker) ? mark.dark : mark.white;
  const initials = ticker.split(':').pop()?.slice(0, 2);
  return (
    <View
      accessible={false}
      style={{
        height: size,
        width: size,
        borderRadius: size * 0.36,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: company ? field : mark.tint,
        borderWidth: 1,
        borderColor: mark.border,
      }}
    >
      {company && failed !== ticker ? (
        <Image
          accessible={false}
          source={company.source}
          contentFit="contain"
          cachePolicy="memory-disk"
          recyclingKey={ticker}
          style={{ height: size * 0.7, width: size * 0.7 }}
          onError={() => setFailed(ticker)}
        />
      ) : (
        <Text style={{ fontFamily: 'Figtree', fontSize: size * 0.36, color: mark.text }}>
          {initials}
        </Text>
      )}
    </View>
  );
}
