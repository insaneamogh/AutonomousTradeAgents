import assetABNB from '../../../assets/daybook/logos/ABNB.png';
import assetADBE from '../../../assets/daybook/logos/ADBE.png';
import assetARM from '../../../assets/daybook/logos/ARM.png';
import assetAVGO from '../../../assets/daybook/logos/AVGO.png';
import assetBA from '../../../assets/daybook/logos/BA.png';
import assetBABA from '../../../assets/daybook/logos/BABA.png';
import assetBAC from '../../../assets/daybook/logos/BAC.png';
import assetCOIN from '../../../assets/daybook/logos/COIN.png';
import assetCOST from '../../../assets/daybook/logos/COST.png';
import assetCRM from '../../../assets/daybook/logos/CRM.png';
import assetCRWD from '../../../assets/daybook/logos/CRWD.png';
import assetDIS from '../../../assets/daybook/logos/DIS.png';
import assetGOOG from '../../../assets/daybook/logos/GOOG.png';
import assetGOOGL from '../../../assets/daybook/logos/GOOGL.png';
import assetGS from '../../../assets/daybook/logos/GS.png';
import assetHOOD from '../../../assets/daybook/logos/HOOD.png';
import assetIBM from '../../../assets/daybook/logos/IBM.png';
import assetINTC from '../../../assets/daybook/logos/INTC.png';
import assetJNJ from '../../../assets/daybook/logos/JNJ.png';
import assetJPM from '../../../assets/daybook/logos/JPM.png';
import assetLLY from '../../../assets/daybook/logos/LLY.png';
import assetMA from '../../../assets/daybook/logos/MA.png';
import assetMETA from '../../../assets/daybook/logos/META.png';
import assetMS from '../../../assets/daybook/logos/MS.png';
import assetMSTR from '../../../assets/daybook/logos/MSTR.png';
import assetMU from '../../../assets/daybook/logos/MU.png';
import assetNFLX from '../../../assets/daybook/logos/NFLX.png';
import assetORCL from '../../../assets/daybook/logos/ORCL.png';
import assetPANW from '../../../assets/daybook/logos/PANW.png';
import assetPFE from '../../../assets/daybook/logos/PFE.png';
import assetPLTR from '../../../assets/daybook/logos/PLTR.png';
import assetRBLX from '../../../assets/daybook/logos/RBLX.png';
import assetSHOP from '../../../assets/daybook/logos/SHOP.png';
import assetSMCI from '../../../assets/daybook/logos/SMCI.png';
import assetSQ from '../../../assets/daybook/logos/SQ.png';
import assetTSM from '../../../assets/daybook/logos/TSM.png';
import assetUBER from '../../../assets/daybook/logos/UBER.png';
import assetV from '../../../assets/daybook/logos/V.png';
import assetWMT from '../../../assets/daybook/logos/WMT.png';
import assetXOM from '../../../assets/daybook/logos/XOM.png';
import assettesla from '../../../assets/daybook/logos/tesla.png';
import assetapple from '../../../assets/daybook/logos/apple.png';
import assetnvidia from '../../../assets/daybook/logos/nvidia.png';
import assetamd from '../../../assets/daybook/logos/amd.png';
import assetmicrosoft from '../../../assets/daybook/logos/microsoft.png';
import assetamazon from '../../../assets/daybook/logos/amazon.png';
import type { ImageSourcePropType } from 'react-native';

type Company = { name: string; source: ImageSourcePropType };
const companies: Record<string, Company> = {
  ABNB: { name: 'Airbnb', source: assetABNB },
  ADBE: { name: 'Adobe', source: assetADBE },
  ARM: { name: 'Arm', source: assetARM },
  AVGO: { name: 'Broadcom', source: assetAVGO },
  BA: { name: 'Boeing', source: assetBA },
  BABA: { name: 'Alibaba', source: assetBABA },
  BAC: { name: 'Bank of America', source: assetBAC },
  COIN: { name: 'Coinbase', source: assetCOIN },
  COST: { name: 'Costco', source: assetCOST },
  CRM: { name: 'Salesforce', source: assetCRM },
  CRWD: { name: 'CrowdStrike', source: assetCRWD },
  DIS: { name: 'Disney', source: assetDIS },
  GOOG: { name: 'Alphabet', source: assetGOOG },
  GOOGL: { name: 'Alphabet', source: assetGOOGL },
  GS: { name: 'Goldman Sachs', source: assetGS },
  HOOD: { name: 'Robinhood', source: assetHOOD },
  IBM: { name: 'IBM', source: assetIBM },
  INTC: { name: 'Intel', source: assetINTC },
  JNJ: { name: 'Johnson & Johnson', source: assetJNJ },
  JPM: { name: 'JPMorgan Chase', source: assetJPM },
  LLY: { name: 'Eli Lilly', source: assetLLY },
  MA: { name: 'Mastercard', source: assetMA },
  META: { name: 'Meta', source: assetMETA },
  MS: { name: 'Morgan Stanley', source: assetMS },
  MSTR: { name: 'Strategy', source: assetMSTR },
  MU: { name: 'Micron', source: assetMU },
  NFLX: { name: 'Netflix', source: assetNFLX },
  ORCL: { name: 'Oracle', source: assetORCL },
  PANW: { name: 'Palo Alto Networks', source: assetPANW },
  PFE: { name: 'Pfizer', source: assetPFE },
  PLTR: { name: 'Palantir', source: assetPLTR },
  RBLX: { name: 'Roblox', source: assetRBLX },
  SHOP: { name: 'Shopify', source: assetSHOP },
  SMCI: { name: 'Super Micro', source: assetSMCI },
  SQ: { name: 'Block', source: assetSQ },
  TSM: { name: 'TSMC', source: assetTSM },
  UBER: { name: 'Uber', source: assetUBER },
  V: { name: 'Visa', source: assetV },
  WMT: { name: 'Walmart', source: assetWMT },
  XOM: { name: 'Exxon Mobil', source: assetXOM },
  TSLA: { name: 'Tesla', source: assettesla },
  AAPL: { name: 'Apple', source: assetapple },
  NVDA: { name: 'Nvidia', source: assetnvidia },
  AMD: { name: 'AMD', source: assetamd },
  MSFT: { name: 'Microsoft', source: assetmicrosoft },
  AMZN: { name: 'Amazon', source: assetamazon },
};

export function instrument(symbol: string) {
  const code = symbol
    .trim()
    .toUpperCase()
    .replace(/^(?:NASDAQ|NYSE|AMEX|US):/, '');
  const ticker = code.match(/^([A-Z]{1,6}) *[0-9]{6}[CP][0-9]{8}$/)?.[1] ?? code;
  const company = Object.prototype.hasOwnProperty.call(companies, ticker)
    ? companies[ticker]
    : undefined;
  return {
    ticker,
    company,
    currency: /^(NSE|BSE|NFO|BFO|CDS|MCX):/.test(code) ? ('INR' as const) : ('USD' as const),
  };
}
