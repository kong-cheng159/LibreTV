'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
export function SectionNavigation({
  links,
  label,
  active,
}: {
  links: ReadonlyArray<{ href: string; label: string }>;
  label: string;
  active?: string;
}) {
  const pathname = usePathname();
  return (
    <nav
      aria-label={label}
      className="flex shrink-0 gap-2 overflow-x-auto pb-2 scrollbar-thin"
    >
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          prefetch={false}
          aria-current={(active || pathname) === link.href ? 'page' : undefined}
          className={cn(
            'shrink-0 rounded-lg border px-4 py-2 text-sm transition-colors',
            (active || pathname) === link.href
              ? 'border-accent/40 bg-accent/10 text-accent'
              : 'border-line text-muted hover:text-content hover:bg-hover'
          )}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
