'use client';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { usePathname } from 'next/navigation';
import { personalLinks } from '@/lib/navigation';
import { useBackAction } from './use-back-action';
import { Dropdown } from 'antd';
export function TVPersonalMenu({ active }: { active: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  useBackAction(open, close);
  return (
    <Dropdown
      open={open}
      onOpenChange={setOpen}
      trigger={['click']}
      placement="bottomLeft"
      menu={{
        selectable: true,
        selectedKeys: [pathname],
        items: personalLinks.map(({ href, label }) => ({
          key: href,
          label: <Link href={href} onClick={close}>{label}</Link>,
        })),
      }}
    >
      <button
        type="button"
        className={`cursor-pointer list-none rounded-lg px-4 py-3 text-lg [&::-webkit-details-marker]:hidden ${active ? 'text-accent bg-accent/10' : ''}`}
      >
        我的 ▾
      </button>
    </Dropdown>
  );
}
