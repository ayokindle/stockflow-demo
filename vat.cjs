// UK VAT rates, from https://www.gov.uk/vat-rates. Saved orders keep the rate
// they were made with, so a change here only affects new and edited orders.
// Zero-rated and exempt sales both add no VAT, but a VAT return treats them differently.
const VAT_RATES = [
  { code: 'standard', label: 'Standard (20%)', rate: 20 },
  { code: 'reduced', label: 'Reduced (5%)', rate: 5 },
  { code: 'zero', label: 'Zero-rated (0%)', rate: 0 },
  { code: 'exempt', label: 'Exempt', rate: 0 }
];
const rateOf = code => VAT_RATES.find(vat => vat.code === code)?.rate;

module.exports = { VAT_RATES, rateOf };
