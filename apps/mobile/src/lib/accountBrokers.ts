/** Brokers whose balance the app can show. */
export const ACCOUNT_BROKERS = {
  alpaca: 'Alpaca',
  zerodha: 'Zerodha',
  groww: 'Groww',
  indmoney: 'INDmoney',
  nse_paper: 'NSE',
} as const;
export type AccountBroker = keyof typeof ACCOUNT_BROKERS;

export const isAccountBroker = (broker: string | undefined): broker is AccountBroker =>
  broker !== undefined && broker in ACCOUNT_BROKERS;
