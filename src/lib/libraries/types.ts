export type LibraryKind = 'webdav' | 'jellyfin' | 'emby';
export interface LibraryInfo {
  id: string;
  name: string;
  kind: LibraryKind;
  baseUrl: string;
  allowPrivate: boolean;
}
export interface LibraryConfig extends LibraryInfo {
  username: string;
  password: string;
  token?: string;
  userId?: string;
}
export interface LibraryItem {
  id: string;
  title: string;
  folder: boolean;
  type: string;
  image?: string;
  year?: number;
  duration?: number;
  position?: number;
  favorite?: boolean;
}
export interface LibraryPage {
  items: LibraryItem[];
  total: number;
  parent: string;
  start: number;
}
export interface LibraryPlayback {
  url: string;
  title: string;
  position: number;
  duration?: number;
  session: string;
}
