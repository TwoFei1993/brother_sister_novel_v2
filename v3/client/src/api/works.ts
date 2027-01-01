/**
 * 作品 API 封装（设计 §6 /api/works）：书架与写作台共用
 *
 * - list：GET /api/works 浅列表（书架卡片所需字段，按最近更新排序；无 revision/createdAt）
 * - get：GET /api/works/:id 全量 Work（PATCH 前取 revision 用）
 * - create / update / delete：POST / PATCH（revision 乐观锁，409 冲突）/ DELETE
 * - 消息流三窗口读（tail/before/since）+ 幂等 upsert + 单条 PATCH（swipe 切换）
 * 类型统一来自 @shared/work，与 server 校验 schema 同源。
 */
import { apiFetch } from './client';
import type { Message,PolishChapterInput,SelectChapterInput } from '@shared/message';
import type { Work, WorkMode, WorkStats } from '@shared/work';

/** GET /api/works 浅列表项（server listWorks 返回形状，stats 未写入前缺省） */
export interface WorkSummary {
  id: string;
  title: string;
  mode: WorkMode;
  genre: string;
  updatedAt: number;
  stats?: WorkStats;
  /** 书架分类标签（Phase2；缺省=未分类） */
  shelfTag?: string;
}

/** 新建作品入参（绑定三类资产 id；regexScriptIds/voiceMap 走默认；settings 可整体指定） */
export interface CreateWorkInput {
  title: string;
  mode: WorkMode;
  genre: string;
  characterIds?: string[];
  worldbookIds?: string[];
  presetId?: string;
  /** 完整设置对象（如向导「创建作品并导入大纲」携带 chapterOutlines/pastedOutline）；缺省走 defaultNovelSettings */
  settings?: Work['settings'];
  /** 短剧模式可选项（mode='duanju' 时生效；server 同事务初始化 project.json） */
  duanju?: { targetEpisodes?: number; style?: string; protagonists?: string };
}

/** 改名入参：revision 取自最新全量 Work（409 冲突时调用方提示刷新） */
export interface UpdateWorkTitleInput {
  revision: number;
  title: string;
}

/** 作品设置保存入参（写作台设置抽屉/语音绑定面板）：全部可选，只传变更项 */
export interface UpdateWorkSettingsInput {
  bindings?: Work['bindings'];
  revision: number;
  title?: string;
  /** 绑定资产（作品设置可编辑名单）：角色卡/世界书多选、预设单选 */
  characterIds?: string[];
  worldbookIds?: string[];
  /** 势力/物品道具绑定（移动端 BindingsPane/策划案应用写入） */
  factionIds?: string[];
  itemIds?: string[];
  presetId?: string;
  settings?: Work['settings'];
  allowCardOverride?: boolean;
  viewPreference?: Work['viewPreference'];
  /** 角色名 → TTS 声音 id（TTS 分声绑定，Task 29） */
  voiceMap?: Work['voiceMap'];
  /** 书架分类标签（Phase2；空串=清除） */
  shelfTag?: string;
}

export async function listWorks(): Promise<WorkSummary[]> {
  return apiFetch<WorkSummary[]>('/api/works');
}

export async function getWork(id: string): Promise<Work> {
  return apiFetch<Work>(`/api/works/${id}`);
}

export async function createWork(input: CreateWorkInput): Promise<Work> {
  return apiFetch<Work>('/api/works', {
    method: 'POST',
    body: JSON.stringify({
      characterIds: [],
      worldbookIds: [],
      presetId: '',
      ...input,
    }),
  });
}

export async function updateWorkTitle(id: string, input: UpdateWorkTitleInput): Promise<Work> {
  return updateWork(id, input);
}

/** 建书弹窗的 AI 预选预览（书还没建：书籍信息内联；2026-11-27 用户反馈：选了什么就默认勾选对应的） */
export interface PresetPickPreviewBody {
  presetId: string;
  title?: string;
  genre?: string;
  storyTones?: string[];
  customStoryTone?: string;
  writingStyle?: string;
  fandomSource?: string;
  fandomType?: string;
  fandomNotes?: string;
}

export async function presetPickPreview(
  body: PresetPickPreviewBody,
): Promise<{ overrides: Record<string, boolean>; reasons: Record<string, string> }> {
  return apiFetch(`/api/works/preset-pick-preview`, { method: 'POST', body: JSON.stringify(body) });
}

/** PATCH /api/works/:id 通用更新（revision 乐观锁；返回更新后的全量 Work，revision+1） */
export async function updateWork(id: string, input: UpdateWorkSettingsInput): Promise<Work> {
  return apiFetch<Work>(`/api/works/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

// ---------- 消息流（设计 §4.6 三窗口 / §9.2 幂等入库） ----------

/** GET .../messages 响应：hasMore 仅在 tail/before 模式返回（更早方向还有内容） */
export interface MessagesPage {
  messages: Message[];
  hasMore?: boolean;
}

/** 三窗口读取入参（三选一，与 server messages 路由语义一致） */
export type MessagesQuery = { tail?: number } | { before: string; limit?: number } | { since: string };

function toQueryString(query: MessagesQuery): string {
  const p = new URLSearchParams();
  if ('since' in query) p.set('since', query.since);
  else if ('before' in query) {
    p.set('before', query.before);
    p.set('limit', String(query.limit ?? 50));
  } else p.set('tail', String(query.tail ?? 50));
  return p.toString();
}

export async function listMessages(workId: string, query: MessagesQuery = {}): Promise<MessagesPage> {
  return apiFetch<MessagesPage>(`/api/works/${workId}/messages?${toQueryString(query)}`);
}

/** 生成完成幂等入库（§9.2 upsert 可安全重试）；server upsert 会 bump work.revision 并随响应返回 */
export async function upsertMessage(workId: string, message: Message): Promise<{ ok: boolean; revision?: number }> {
  return apiFetch<{ ok: boolean; revision?: number }>(`/api/works/${workId}/messages`, {
    method: 'POST',
    body: JSON.stringify(message),
  });
}

/** 单条消息更新（swipe 切换等）：last-write-wins 整条替换 */
export async function patchMessage(workId: string, message: Message): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/works/${workId}/messages/${message.id}`, {
    method: 'PATCH',
    body: JSON.stringify(message),
  });
}

export function savePolishCandidate(workId:string,messageId:string,input:PolishChapterInput){
  return apiFetch<Message>(`/api/works/${workId}/messages/${messageId}/polish`,{
    method:'POST',body:JSON.stringify(input),
  });
}
export function selectChapterVersion(workId:string,messageId:string,input:SelectChapterInput){
  return apiFetch<Message>(`/api/works/${workId}/messages/${messageId}/select`,{
    method:'POST',body:JSON.stringify(input),
  });
}

/** 删除单条消息（深度测试 D3）：server 幂等删除并重算 stats；404=已不存在 */
export async function deleteMessage(workId: string, messageId: string): Promise<void> {
  await apiFetch<{ ok: boolean }>(`/api/works/${workId}/messages/${messageId}`, { method: 'DELETE' });
}

/** DELETE 幂等（server 删整目录）；204/200 均视为成功 */
export async function deleteWork(id: string): Promise<void> {
  await apiFetch<{ ok: boolean }>(`/api/works/${id}`, { method: 'DELETE' });
}

/** 回收站条目（GET /api/trash 列表项）：snapshot = 删除时生成的「时间戳-uuid」备份目录名；
 *  corrupt = 该快照的作品文件已损坏，不能恢复，只能彻底删除 */
export interface TrashEntry {
  id: string;
  snapshot: string;
  title: string;
  corrupt?: boolean;
}

/** 彻底删除回收站里的一个快照（DELETE /api/trash/:id/:snapshot）：不可恢复；快照不存在 404 */
export async function purgeTrashEntry(id: string, snapshot: string): Promise<void> {
  await apiFetch<{ ok: boolean }>(`/api/trash/${id}/${snapshot}`, { method: 'DELETE' });
}
