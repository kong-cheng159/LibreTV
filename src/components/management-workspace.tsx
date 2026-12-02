import Link from 'next/link';
import type { ReactNode } from 'react';
import { AppShell } from './app-shell';
export function ManagementWorkspace({
  title,
  description,
  links,
  active,
  relatedLink,
  children,
}: {
  title: string;
  description: string;
  links: ReadonlyArray<{ href: string; label: string }>;
  active: string;
  relatedLink: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <AppShell fill>
      <main className="shell flex-1 min-h-0 w-full flex flex-col py-5 sm:py-7">
        <header className="shrink-0 mb-5">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <h1 className="section-title">{title}</h1>
            <Link href={relatedLink.href} className="text-sm text-accent">
              {relatedLink.label} →
            </Link>
          </div>
          <p className="mt-2 text-sm text-muted">{description}</p>
        </header>
        <div className="flex-1 min-h-0 grid grid-rows-[auto_minmax(0,1fr)] lg:grid-rows-1 lg:grid-cols-[180px_minmax(0,1fr)] gap-4">
          <nav
            aria-label={`${title}分类`}
            className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-y-auto pb-2 lg:p-2 lg:rounded-xl lg:border lg:border-line self-start max-w-full"
          >
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                prefetch={false}
                aria-current={active === link.href ? 'page' : undefined}
                className={`shrink-0 rounded-lg px-4 py-3 text-sm ${active === link.href ? 'text-accent bg-accent/10' : 'text-muted hover:text-content hover:bg-hover'}`}
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <section className="min-h-0 min-w-0 overflow-y-auto rounded-xl border border-line bg-card p-4 sm:p-5">
            {children}
          </section>
        </div>
      </main>
    </AppShell>
  );
}
