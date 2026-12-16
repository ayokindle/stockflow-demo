# Product photos and barcodes

Administrators can edit products, and give each one a barcode and
a photo. Everyone who can see products can see both.

## Barcodes

- A barcode is optional, and each one belongs to a single product. A removed
  product keeps its barcode.
- EAN-8, UPC (12 digits) and EAN-13 are accepted. The last digit is checked, so
  most typing mistakes are refused.
- A UPC is stored as an EAN-13 with a leading 0. Scanners report the same code
  either way, so both forms find the product.
- The Products search finds barcodes. On purchase and sales orders, scan into
  the Product box to choose a product.
- A CSV import can include a `barcode` column. An import only adds products, so
  it cannot add barcodes to existing ones. Format the column as text in Excel,
  which otherwise drops leading zeros.

## Photos

- The browser shrinks a photo to at most 800 pixels a side and converts it to
  JPEG. This also removes the location that phones store in photos.
- Photos are stored in the database, in `product_photos`, so a database backup
  includes them. Expect very roughly 100 KB for each photo.
- Photos can only be opened by someone who is logged in. The online shop and
  self-checkout will need their own way to read them.
