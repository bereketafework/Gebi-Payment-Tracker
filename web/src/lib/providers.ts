/**
 * Provider keys from rules/bundle/bundle.json (the parser's provider ids used on transactions).
 * Used for filter dropdowns and rule editors; display names on transactions come from the API.
 */
export const KNOWN_PROVIDERS: { key: string; name: string; shortName: string; type: 'bank' | 'wallet' }[] = [
  { key: 'cbe', name: 'Commercial Bank of Ethiopia', shortName: 'CBE', type: 'bank' },
  { key: 'telebirr', name: 'telebirr', shortName: 'telebirr', type: 'wallet' },
  { key: 'cbebirr', name: 'CBE Birr', shortName: 'CBE Birr', type: 'wallet' },
  { key: 'boa', name: 'Bank of Abyssinia', shortName: 'BoA', type: 'bank' },
  { key: 'dashenbank', name: 'Dashen Bank', shortName: 'Dashen', type: 'bank' },
  { key: 'awashbank', name: 'Awash Bank', shortName: 'Awash', type: 'bank' },
  { key: 'mpesa', name: 'M-Pesa Ethiopia', shortName: 'M-Pesa', type: 'wallet' },
  { key: 'hibretbank', name: 'Hibret Bank', shortName: 'Hibret', type: 'bank' },
  { key: 'coopbank', name: 'Cooperative Bank of Oromia', shortName: 'Coop', type: 'bank' },
  { key: 'zemenbank', name: 'Zemen Bank', shortName: 'Zemen', type: 'bank' },
  { key: 'wegagenbank', name: 'Wegagen Bank', shortName: 'Wegagen', type: 'bank' },
  { key: 'nibbank', name: 'Nib International Bank', shortName: 'Nib', type: 'bank' },
  { key: 'amharabank', name: 'Amhara Bank', shortName: 'Amhara', type: 'bank' },
  { key: 'abaybank', name: 'Abay Bank', shortName: 'Abay', type: 'bank' },
  { key: 'oromiabank', name: 'Oromia Bank', shortName: 'Oromia', type: 'bank' },
  { key: 'enatbank', name: 'Enat Bank', shortName: 'Enat', type: 'bank' },
  { key: 'berhanbank', name: 'Berhan Bank', shortName: 'Berhan', type: 'bank' },
  { key: 'bunnabank', name: 'Bunna Bank', shortName: 'Bunna', type: 'bank' },
  { key: 'ahadubank', name: 'Ahadu Bank', shortName: 'Ahadu', type: 'bank' },
  { key: 'hijrabank', name: 'Hijra Bank', shortName: 'Hijra', type: 'bank' },
  { key: 'zamzambank', name: 'ZamZam Bank', shortName: 'ZamZam', type: 'bank' },
  { key: 'addisbank', name: 'Addis International Bank', shortName: 'Addis', type: 'bank' },
  { key: 'anbesabank', name: 'Lion International Bank', shortName: 'Lion', type: 'bank' },
  { key: 'globalbank', name: 'Global Bank Ethiopia', shortName: 'Global', type: 'bank' },
  { key: 'gadaabank', name: 'Gadaa Bank', shortName: 'Gadaa', type: 'bank' },
  { key: 'gohbetochbank', name: 'Goh Betoch Bank', shortName: 'Goh Betoch', type: 'bank' },
  { key: 'omobank', name: 'Omo Bank', shortName: 'Omo', type: 'bank' },
  { key: 'rammisbank', name: 'Rammis Bank', shortName: 'Rammis', type: 'bank' },
  { key: 'shabellebank', name: 'Shabelle Bank', shortName: 'Shabelle', type: 'bank' },
  { key: 'sidamabank', name: 'Sidama Bank', shortName: 'Sidama', type: 'bank' },
  { key: 'siinqeebank', name: 'Siinqee Bank', shortName: 'Siinqee', type: 'bank' },
  { key: 'siketbank', name: 'Siket Bank', shortName: 'Siket', type: 'bank' },
  { key: 'tsedeybank', name: 'Tsedey Bank', shortName: 'Tsedey', type: 'bank' },
  { key: 'tsehaybank', name: 'Tsehay Bank', shortName: 'Tsehay', type: 'bank' },
];

export function providerShortName(key: string): string {
  return KNOWN_PROVIDERS.find((p) => p.key === key)?.shortName ?? key;
}

export function providerName(key: string): string {
  return KNOWN_PROVIDERS.find((p) => p.key === key)?.name ?? key;
}
