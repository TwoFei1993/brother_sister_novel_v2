/**
 * 全书策划对话的纯函数（自 ../BookOutlineChat.tsx 拆出）：回复清洗、系统提示词组装、应用阶段文案。
 * 不含 React 状态；会话/后台任务/应用的编排在 BookOutlineChat。
 */
import type { Work } from '@shared/work';

import { bookPlannerSystem } from '../../../../planner/book-planner';
import type { ApplyStage } from '../book-outline-apply';

export const strip = (t: string): string => t.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

/** 书内策划系统提示词：注入本书题材/核心矛盾/背景（零章节即可开聊，不带正文尾部） */
export function buildPlannerSystem(work: Work): string {
  return bookPlannerSystem({
    title: work.title,
    genre: work.settings.subGenre || work.settings.genre,
    settingsBits: [
      work.settings.subGenre || work.settings.genre,
      work.settings.coreConflict ? `核心矛盾：${work.settings.coreConflict}` : '',
      work.settings.backgroundNote ? `背景：${work.settings.backgroundNote.slice(0, 80)}` : '',
    ].filter(Boolean).join('；'),
    chapterCount: 0,
    chapterTail: '',
  });
}

/** 应用进行中的按钮文案（按当前应用阶段） */
export function applyStageText(aiStage: ApplyStage | null): string {
  return aiStage === 'cards' ? '建角色卡…' : aiStage === 'worldbook' ? '建世界书…' : aiStage === 'settings' ? '写入资料…' : '应用中…';
}
