import type {Policy} from '../../policy';
import type {BookRow,Finding} from '../../inspect';
import {checkLinks} from '../../story/events';
import {mindAudit} from '../mind';
import {ancestors} from './ancestors';

type Hints={id:string;desc:string}[];

const only=(chapter:number)=>(f:Finding)=>f.chapter===chapter;

// 增量体检本章：只读本章正文与指向本章的因果祖先正文，其余历史章节不读取 text。
// 结果与全书体检后按本章过滤等价（history 只含前章）。
export function auditChapter(p:Policy,current:BookRow,history:readonly BookRow[],hints?:Hints):Finding[]{
  const links=p.links;
  const related=links?ancestors(links,current.chapter):new Set<number>();
  const rows=related.size?[...history.filter(r=>related.has(r.chapter)),current]:[current];
  return [
    ...checkLinks(links,rows,hints),
    ...mindAudit(p,[current]),
  ].filter(only(current.chapter));
}
