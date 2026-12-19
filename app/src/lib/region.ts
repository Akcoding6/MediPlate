// Which country's shops the user buys in. Decides which Open Food Facts products rank first,
// where "Better swap" looks, and which product names are shown. Default: United Kingdom.
export type Region = 'uk' | 'nl';

export const REGIONS: { id: Region; name: string; offCountry: string }[] = [
  { id: 'uk', name: 'United Kingdom', offCountry: 'en:united-kingdom' },
  { id: 'nl', name: 'Netherlands', offCountry: 'en:netherlands' },
];

let current: Region = 'uk';
export const getRegion = () => current;
export const setRegion = (r: Region | undefined) => {
  current = r ?? 'uk';
};
export const regionInfo = (r: Region = current) => REGIONS.find((x) => x.id === r) ?? REGIONS[0];
