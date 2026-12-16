# VAT

Each product has its own UK VAT rate. The rates are in `vat.cjs`, from
https://www.gov.uk/vat-rates.

| Rate | VAT | Examples from GOV.UK |
|---|---|---|
| Standard | 20% | Most goods, including sweets, crisps and alcohol |
| Reduced | 5% | Children's car seats, home energy |
| Zero-rated | 0% | Most other food |
| Exempt | None | Some services, such as insurance |

Zero-rated and exempt sales both add no VAT, but a VAT return treats them
differently. Check individual foods in
[VAT Notice 701/14](https://www.gov.uk/guidance/food-products-and-vat-notice-70114).

## How it works

- Selling prices include VAT. A £12.00 product at 20% contains £2.00 of VAT.
- Supplier costs on purchase orders exclude VAT, so it is added on top.
- VAT is worked out on the total for each rate and rounded to the nearest penny.
- An order keeps the rates it was saved with. Changing a product's rate only
  affects orders that are created or edited afterwards.
- If the business is not VAT registered, turn off **VAT registered** in Settings.
  Sales then have no VAT. Purchase orders still do, because suppliers charge it.
- A CSV import can include a `vat_rate` column with 20, 5, 0 or exempt. Products
  without one get the standard rate.
