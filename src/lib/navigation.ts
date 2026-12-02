export const sourceSections = [
  { id: 'vod', label: '点播源', href: '/sources/vod' },
  { id: 'live', label: '直播源', href: '/sources/live' },
  { id: 'subscriptions', label: '订阅与导入', href: '/sources/subscriptions' },
] as const;
export const settingSections = [
  { id: 'playback', label: '播放', href: '/settings/playback' },
  { id: 'display', label: '界面与显示', href: '/settings/display' },
  { id: 'network', label: '网络与封面', href: '/settings/network' },
  { id: 'home', label: '首页与内容', href: '/settings/home' },
  { id: 'storage', label: '存储', href: '/settings/storage' },
  { id: 'privacy', label: '隐私与备份', href: '/settings/privacy' },
  { id: 'update', label: '更新与关于', href: '/settings/update' },
  { id: 'github-sync', label: 'GitHub 同步', href: '/settings/github-sync' },
] as const;
export type SourceSection = (typeof sourceSections)[number]['id'];
export type SettingSection = (typeof settingSections)[number]['id'];
export const mediaLinks = [
  { href: '/libraries', label: '外部媒体库' },
  { href: '/local', label: '本地媒体' },
];
export const personalLinks = [
  { href: '/my', label: '我的追剧' },
  { href: '/history', label: '观看历史' },
  { href: '/downloads', label: '下载中心' },
];
