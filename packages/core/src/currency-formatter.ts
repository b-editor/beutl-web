const zeroDecimalCurrencies = [
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "JPY",
  "KMF",
  "KRW",
  "MGA",
  "PYG",
  "RWF",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
];

export function isZeroDecimalCurrency(currency: string): boolean {
  return zeroDecimalCurrencies.includes(currency.toUpperCase());
}

export function formatAmount(amount: number, currency: string, lang: string) {
  const formatter = new Intl.NumberFormat(lang, {
    style: "currency",
    currency: currency,
  });

  if (isZeroDecimalCurrency(currency)) {
    return formatter.format(amount);
  } else {
    return formatter.format(amount / 100);
  }
}
