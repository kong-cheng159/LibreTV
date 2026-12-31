import {create} from 'zustand';
import {persist} from 'zustand/middleware';
import type {SourceConfig} from './types';
type Policy={timeoutMs?:number;proxy?:string;detail?:boolean;plays?:number;wins?:number};
export function endpoint(url:string){
 try{return new URL(url.trim()).href.replace(/\/+$/,'')}catch{return url.trim()}
}
export const usePolicies=create<{sites:Record<string,Policy>;minutes:number}>()(persist(()=>({sites:{},minutes:0}),{name:'libretv-source-policies'}));
export function policy(url:string):Policy{return usePolicies.getState().sites[endpoint(url)]??{}}
export function patchPolicy(url:string,change:Policy){
 usePolicies.setState(({sites})=>({sites:{...sites,[endpoint(url)]:{...policy(url),...change}}}))
}
export function withTimeout(source:SourceConfig){
 const timeoutMs=policy(source.url).timeoutMs;
 return timeoutMs?{...source,timeoutMs}:source
}
export function playRate(url:string){
 const p=policy(url);
 return p.plays?(p.wins??0)/p.plays:-1
}
export function recordPlay(url:string,ok:boolean){
 const p=policy(url);
 patchPolicy(url,{plays:(p.plays??0)+1,wins:(p.wins??0)+Number(ok)})
}
