import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const labels = { history: '观看历史', watchlist: '我的追剧', recommend: '推荐' };
type Module = keyof typeof labels;
export type Group = { name: string; keys: string[] };
interface Preferences {
  order: Module[];
  hidden: Module[];
  groups: Group[];
  active: string;
}
export const useHomePreferences = create<Preferences>()(persist<Preferences>(() => ({
  order: ['watchlist', 'history', 'recommend'] as Module[], hidden: [], groups: [], active: '',
}), { name: 'libretv.home.v1' }));

