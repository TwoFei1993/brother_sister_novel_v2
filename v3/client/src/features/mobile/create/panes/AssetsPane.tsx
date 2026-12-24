/**
 * 资料分区：作品设定摘要 + 分卷规划（卷管主线节奏）+ 章节大纲（章管具体剧情）。
 * 卷/章分层编辑（用户要求：卷和章节区分开且可直接使用）——两层分开保存（PATCH work.settings）。
 * 三个区块的视图拆在同目录 assets-pane/ 下；编辑态与保存在本文件。
 */
import { useState } from 'react';

import { apiFetch } from '../../../../api/client';
import { updateWork } from '../../../../api/works';
import FanficSection from '../../../workbench/dialog/FanficSection';
import type { VolumeOutlineItem, Work } from '@shared/work';

import { ChapterOutlineSection } from './assets-pane/ChapterOutlineSection';
import { VolumeOutlineSection } from './assets-pane/VolumeOutlineSection';
import { WorkSettingsSection } from './assets-pane/WorkSettingsSection';

export function AssetsPane({ work, nextIndex, onUpdated }: { work: Work; nextIndex: number; onUpdated: (w: Work) => void }) {
  const s = work.settings;
  const outlines = s.chapterOutlines ?? [];
  const volumes = s.volumeOutlines ?? [];
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftPlot, setDraftPlot] = useState('');
  const [saving, setSaving] = useState(false);
  // 分卷规划（卷规划层）：点条目展开编辑；全空保存 = 删除该卷
  const [volEditingIdx, setVolEditingIdx] = useState<number | null>(null);
  const [volDraft, setVolDraft] = useState<VolumeOutlineItem | null>(null);
  const [volSaving, setVolSaving] = useState(false);

  function startEdit(o: { index: number; title: string; plot: string }): void {
    setEditingIdx(o.index);
    setDraftTitle(o.title);
    setDraftPlot(o.plot);
  }

  /** 保存改写：settings 整体替换（乐观锁），失败提示重试 */
  async function saveOutline(index: number): Promise<void> {
    if (saving) return;
    setSaving(true);
    try {
      const nextOutlines = outlines.map((o) =>
        o.index === index ? { ...o, title: draftTitle.trim() || o.title, plot: draftPlot } : o,
      );
      const latest = await apiFetch<Work>(`/api/works/${work.id}`);
      const updated = await updateWork(work.id, {
        revision: latest.revision,
        settings: { ...work.settings, chapterOutlines: nextOutlines },
      });
      onUpdated(updated);
      setEditingIdx(null);
    } catch {
      alert('大纲保存失败（可能版本冲突），请重试');
    } finally {
      setSaving(false);
    }
  }

  // ---------- 分卷规划（卷规划层，与章细纲分层——用户可直接使用） ----------

  function startVolEdit(v: VolumeOutlineItem): void {
    setVolEditingIdx(v.index);
    setVolDraft({ ...v });
  }

  function startVolAdd(): void {
    const draft: VolumeOutlineItem = {
      index: volumes.reduce((mx, v) => Math.max(mx, v.index), 0) + 1,
      title: '',
      summary: '',
    };
    setVolDraft(draft);
    setVolEditingIdx(draft.index);
  }

  /** 保存卷：title/summary 全空 = 删除该卷，否则按卷号 upsert（乐观锁 PATCH） */
  async function saveVolume(): Promise<void> {
    if (!volDraft || volSaving) return;
    setVolSaving(true);
    try {
      const empty = volDraft.title.trim() === '' && volDraft.summary.trim() === '';
      const list = (empty ? volumes.filter((v) => v.index !== volDraft.index) : [...volumes.filter((v) => v.index !== volDraft.index), volDraft])
        .map((v) => ({
          index: v.index,
          title: v.title.trim(),
          summary: v.summary.trim(),
          ...(Number.isFinite(v.startChapter) && v.startChapter ? { startChapter: Math.max(1, Math.floor(v.startChapter)) } : {}),
          ...(Number.isFinite(v.chapterCount) && v.chapterCount ? { chapterCount: Math.max(1, Math.floor(v.chapterCount)) } : {}),
        }))
        .sort((a, b) => a.index - b.index);
      const latest = await apiFetch<Work>(`/api/works/${work.id}`);
      const updated = await updateWork(work.id, {
        revision: latest.revision,
        settings: { ...work.settings, volumeOutlines: list },
      });
      onUpdated(updated);
      setVolEditingIdx(null);
      setVolDraft(null);
    } catch {
      alert('分卷保存失败（可能版本冲突），请重试');
    } finally {
      setVolSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      <WorkSettingsSection settings={s} />

      {/* ---------- 同人原著资料（与桌面作品设置同一组件）：填原著名 → 联网搜索设定录入世界书 → 素材绑定页查看校对 ---------- */}
      {work.genre === 'fanfic' && <FanficSection work={work} onSaved={onUpdated} />}

      {/* ---------- 分卷规划（卷规划层，在章细纲之上） ---------- */}
      <VolumeOutlineSection
        volumes={volumes}
        volEditingIdx={volEditingIdx}
        volDraft={volDraft}
        volSaving={volSaving}
        onStartEdit={startVolEdit}
        onDraftChange={setVolDraft}
        onSave={saveVolume}
        onAdd={startVolAdd}
        onCancel={() => {
          setVolEditingIdx(null);
          setVolDraft(null);
        }}
      />

      <ChapterOutlineSection
        outlines={outlines}
        volumes={volumes}
        nextIndex={nextIndex}
        editingIdx={editingIdx}
        draftTitle={draftTitle}
        draftPlot={draftPlot}
        saving={saving}
        onStartEdit={startEdit}
        onTitleChange={setDraftTitle}
        onPlotChange={setDraftPlot}
        onSave={saveOutline}
        onCancel={() => setEditingIdx(null)}
      />
    </div>
  );
}
