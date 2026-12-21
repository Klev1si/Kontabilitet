import Image from 'next/image';

export function BrandLogo({ compact = false }: { compact?: boolean }) {
  return (
    <Image
      src="/icons/klemora.png"
      alt="Klemora"
      width={982}
      height={212}
      unoptimized
      loading="eager"
      className={`brand-logo h-auto ${compact ? 'w-28 sm:w-32' : 'mb-6 w-48'}`}
    />
  );
}
