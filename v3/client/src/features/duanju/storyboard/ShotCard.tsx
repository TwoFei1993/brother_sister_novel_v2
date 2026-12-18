/**
 * 镜头卡（frontend-design 精修版）：序号章 + 分组字段（mini-label 上置）+ 帧区/工具分列
 *
 * - 头部：S 序号章（accent 圆章）+ 景别/运镜/时长规格字段（mini-label 可辨）+ stale 角标
 * - 字段：动作对（起→终点）、站位/声音、台词、关联（角色/场景 select+badge）
 * - 工具列：ShotTools（复制→即梦/豆包→分镜图→传成品→成品播放）
 */
import { useRef, useState } from 'react';

import { useDuanjuStore } from '../store';
import { uploadDuanjuVideo, duanjuFileUrl } from '../../../api/duanju';
import { Field, inputCls, ShotFields } from './audit/ShotFields';
import { isShotStale } from '../lib/stale';
import { estimateVideoMinutes } from '../lib/videoProduce';
import { loadComfyConfig } from '../lib/comfy';
import type { DuanjuShot } from '@shared/duanju';
import FramesGrid from './FramesGrid';
import ShotTools from './ShotTools';
import { uploadDuanjuImageFile } from '../../../api/duanju';
import { useLocalVideoGen, type LocalGenProgress } from '../../../hooks/useLocalVideoGen';

interface Props {
  workId: string;
  shot: DuanjuShot;
}

export default function ShotCard({ workId, shot }: Props) {
  const { project, patch } = useDuanjuStore();
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // hook 必须在条件 return 之前调用（React hooks 规则——P2 修复：条件 hook 在组件复用时会崩）
  const localGen = useLocalVideoGen(workId, shot);
  if (!project) return null;
  const stale = isShotStale(shot, project);
  const hasImage = (shot.frames?.length ?? 0) > 0 || !!shot.gridImage;
  async function save(next: Partial<DuanjuShot>): Promise<void> {
    const current = useDuanjuStore.getState().project;
    if (!current?.shots.some(s=>s.id===shot.id)) return;
    const shots = current.shots.map((s) => (s.id === shot.id ? { ...s, ...next, updatedAt: Date.now() } : s));
    await patch(workId, { shots });
  }

  async function copyVideoPrompt(): Promise<void> {
    const { buildVideoPrompt } = await import('../lib/prompts/prompts-video');
    try {
      await navigator.clipboard.writeText(buildVideoPrompt(shot, project!));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('复制失败——请手动选择文本复制');
    }
  }

  /** 下载分镜图：旧整图 gridImage / 新分帧首帧（喂即梦） */
  function downloadGridImage(): void {
    const path = shot.gridImage?.path ?? shot.frames?.[0]?.image?.path;
    if (!path) return;
    const a = document.createElement('a');
    a.href = duanjuFileUrl(workId, path);
    a.download = `S${String(shot.index).padStart(2, '0')}.png`;
    a.click();
  }

  async function onVideoPicked(e: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || uploading) return;
    setUploading(true);
    setError(null);
    try {
      await uploadDuanjuVideo(workId, shot.id, file);
      await useDuanjuStore.getState().load(workId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败，请重试');
    } finally {
      setUploading(false);
    }
  }

  const specInput =
    'h-8 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-1.5 text-center text-[13px] outline-none focus:border-[hsl(var(--accent))]';

  return (
    <div className="rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))]/60 p-3 sm:p-4" data-testid="duanju-shot-card">
      <div className="flex flex-col gap-5 sm:flex-row sm:gap-6">
        {/* 左列：帧区 + 工具组 */}
        <div className="w-full shrink-0 sm:w-60">
          <div className="relative">
            {stale && (
              <span className="absolute left-1.5 top-1.5 z-10 rounded-full bg-[hsl(var(--danger))] px-2 py-0.5 text-[11px] text-white">
                待刷新
              </span>
            )}
            <FramesGrid workId={workId} shot={shot} project={project} onPickFrame={(i) => void localGen.run({ frameIdx: i })} pickBusy={localGen.state !== null} />
          </div>
          <div className="mt-2.5">
            <ShotTools
              workId={workId}
              shot={shot}
              hasImage={hasImage}
              copied={copied}
              uploading={uploading}
              fileRef={fileRef}
              onCopy={() => void copyVideoPrompt()}
              onUploadVideo={(e) => void onVideoPicked(e)}
              onOpenFilePicker={() => fileRef.current?.click()}
              onDownloadImage={downloadGridImage}
              localGenAvailable={localGen.available}
              localGenState={localGen.state}
              onLocalGen={() => void localGen.run()}
              onLocalGenTrial={() => void localGen.run({ trial: true })}
              localGenError={localGen.error}
            />
          </div>
        </div>

        {/* 右列：字段组（细竖线与帧区分栏，贴合 border-soft 设计语言） */}
        <div className="min-w-0 flex-1 sm:border-l sm:border-[hsl(var(--border-soft))] sm:pl-5">
          {/* 头部：序号章 + 规格字段 */}
          <div className="flex flex-wrap items-end gap-x-2 gap-y-2">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[hsl(var(--accent))] text-sm font-bold text-[hsl(var(--accent))]"
              aria-label={`镜头 ${shot.index}`}
            >
              {shot.index}
            </span>
            <Field label="景别" className="w-[4.5rem]">
              <input value={shot.shotSize} onChange={(e) => void save({ shotSize: e.target.value })} className={specInput} />
            </Field>
            <Field label="运镜" className="w-[4.5rem]">
              <input value={shot.cameraMove} onChange={(e) => void save({ cameraMove: e.target.value })} className={specInput} />
            </Field>
            <Field label="时长(秒)" className="w-[3.5rem]" >
              <input
                type="number"
                min={1}
                max={120}
                value={shot.durationSec ?? 8}
                onChange={(e) => void save({ durationSec: Math.max(1, Math.min(120, Number(e.target.value) || 8)) })}
                title={`预估时长——剧本导出时间轴依据；本地生成预计 ~${estimateVideoMinutes(shot.durationSec ?? 8, loadComfyConfig().videoQuality ?? 'high')} 分钟（当前画质档）`}
                className={specInput}
              />
            </Field>
            <Field label="钩子" className="w-[6.5rem]" >
              <select
                value={shot.hookType ?? ''}
                onChange={(e) => void save({ hookType: e.target.value || undefined })}
                title="叙事钩子——每 3 镜至少 1 个强钩子（reveal/reversal/callback）保完播"
                className="h-8 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-1.5 text-[13px] outline-none"
              >
                <option value="">过场</option>
                <option value="reveal">揭示</option>
                <option value="reversal">反转</option>
                <option value="callback">回收</option>
                <option value="suspense">悬念</option>
                <option value="chase">追逐</option>
                <option value="visual-joke">视觉笑点</option>
                <option value="tender">情感</option>
                <option value="expression-beat">表情节拍</option>
              </select>
            </Field>
            <Field label="场景" className="min-w-[7rem] flex-1">
              <select
                value={shot.unresolvedScene ? '__missing' : shot.sceneId ?? ''}
                onChange={(e) => void save({ sceneId: e.target.value || null, unresolvedScene: undefined })}
                className="h-8 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-1.5 text-[13px] outline-none"
              >
                {shot.unresolvedScene && <option value="__missing" disabled>未匹配：{shot.unresolvedScene}</option>}
                <option value="">未指定</option>
                {project.scenes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <ShotFields shot={shot} project={project} save={save} />

          {/* 生图 prompt 折叠 */}
          <details className="mt-2 text-xs text-[hsl(var(--fg-muted))]">
            <summary className="cursor-pointer select-none">提示词（分帧 prompt 数据源，可改后重roll）</summary>
            <textarea
              defaultValue={shot.gridPrompt}
              onBlur={(e) => e.target.value !== shot.gridPrompt && void save({ gridPrompt: e.target.value })}
              rows={4}
              className={`${inputCls} mt-1 font-mono leading-5`}
              aria-label="四宫格 prompt"
            />
          </details>

          {error && (
            <p className="mt-2 text-xs text-[hsl(var(--danger))]" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
