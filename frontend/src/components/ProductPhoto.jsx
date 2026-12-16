// Decorative: the product's name is always shown beside it.
export default function ProductPhoto({ src, size = 36 }) {
  return <span className="product-photo" style={{ width: size, height: size }}>
    {src ? <img src={src} alt="" loading="lazy" /> : <span aria-hidden="true">▧</span>}
  </span>;
}
