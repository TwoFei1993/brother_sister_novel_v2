import { deliveryStamp } from '@shared/duanju/delivery';
/**
 * 出图/导出分区（共识 D8 / 实施计划 T3.4 + T4.2）
 *
 * - 集选择 + 整集导出 zip（server archiver：镜头表 md + E-S 命名四宫格）
 * - 成品连播（Phase 4 EpisodePlayer 实装）
 */
import { useMemo, useState } from 'react';

import { DeliveryReview } from './review/DeliveryReview';
import type { DuanjuProject } from '@shared/duanju';
import { useDuanjuStore } from '../store';
import { duanjuFileUrl } from '../../../api/duanju';
import { buildVideoPrompt } from '../lib/prompts/prompts-video';
import { buildEpisodeScriptText, buildScriptMd, buildScriptTxt, downloadText } from '../lib/exportScript';
import { effectiveEpisodeScript } from '../lib/pipeline/source';
import AssetGallery from './AssetGallery';
import EpisodePlayer from './EpisodePlayer';
import SpendCard from './SpendCard';

export default function ExportPane({ workId }: { workId: string }) {
  const { project, adopt } = useDuanjuStore();
  const [epIndex, setEpIndex] = useState(1);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [merging, setMerging] = useState(false);
  const [result, setResult] = useState<{ workId: string; episodeId: string; path?: string; info: string; warnings?: string[] } | null>(null);

  /** 整集成片合成（server ffmpeg：拼接 + 1080×1890 统一 + 台词字幕烧录 + 响度统一） */
  async function mergeEpisode(): Promise<void> {
    if (!episode || merging) return;
    setMerging(true);
    setResult(null);
    const target = { workId, episodeId: episode.id };
    try {
      const r = await fetch(`/api/works/${workId}/duanju/merge/${episode.id}`, { method: 'POST' });
      const j = (await r.json()) as { ok?: boolean; path?: string; error?: string; shots?: number; durationSec?: number; subtitles?: number; ttsVoiced?: number; warnings?: string[]; project?: DuanjuProject };
      if (!r.ok || !j.ok || !j.path) throw new Error(j.error ?? `合成失败（HTTP ${r.status}）`);
      if (j.project) adopt(workId, j.project);
      setResult({
        ...target,
        warnings: j.warnings,
        path: j.path,
        info: `${j.shots} 镜 · ${Math.floor((j.durationSec ?? 0) / 60)}分${(j.durationSec ?? 0) % 60}秒 · ${j.subtitles} 条字幕 · ${j.ttsVoiced ?? 0} 句合成配音`,
      });
    } catch (err) {
      setResult({ ...target, info: err instanceof Error ? err.message : '合成失败' });
    } finally {
      setMerging(false);
    }
  }

  const episode = useMemo(
    () => project?.episodes.find((e) => e.index === epIndex) ?? null,
    [project, epIndex],
  );
  const shots = useMemo(
    () =>
      project
        ? [...project.shots].filter((s) => s.episodeId === episode?.id).sort((a, b) => a.index - b.index)
        : [],
    [project, episode],
  );

  if (!project) return null;
  const merged = result?.workId === workId && result.episodeId === episode?.id ? result : null;
  const reviewed = !!episode && project.deliveryReviews?.[episode.id] === deliveryStamp(project, episode.id);
  const lastPath = episode?.mergedVideo?.path ?? merged?.path;
  const missing = shots.filter(s => !s.finalVideo?.path).map(s => 'S' + s.index);
  const withImage = shots.filter((s) => (s.frames?.length ?? 0) > 0 || s.gridImage).length;
  const withVideo = shots.filter((s) => s.finalVideo).length;
  /** 本集的分集剧本（没有则为空） */
  const episodeScript = episode ? effectiveEpisodeScript(project, episode) : undefined;

  return (
    <div className="mx-auto w-full max-w-3xl lg:max-w-5xl px-4 py-4" data-testid="duanju-export">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <select
          value={epIndex}
          onChange={(e) => setEpIndex(Number(e.target.value))}
          aria-label="选择集"
          className="h-9 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 text-sm outline-none"
        >
          {project.episodes.map((ep) => (
            <option key={ep.id} value={ep.index}>
              第 {ep.index} 集《{ep.title}》
            </option>
          ))}
        </select>
        <span className="text-xs text-[hsl(var(--fg-muted))]">
          {shots.length} 镜 · {withImage} 已出图 · {withVideo} 已回传成品
        </span>
      </div>

      {/* 成本仪表盘（生图花费可见化） */}
      <SpendCard />

      {episode && (
        <div className="space-y-3">
          {/* 分集剧本正文（设计共识 2026-11-26 M4）：有才显示——「只有第 1 集」的作品第 1 集即原文 */}
          {episodeScript && (
            <button
              type="button"
              onClick={() =>
                downloadText(
                  `E${episode.index}-${episode.title}-分集剧本.txt`,
                  buildEpisodeScriptText(project, episode, episodeScript),
                )
              }
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-[hsl(var(--accent))]/60 text-xs text-[hsl(var(--accent))]"
              data-testid="export-episode-script"
            >
              📜 下载本集剧本（分集剧本正文）
            </button>
          )}
          <a
            href={`/api/works/${workId}/duanju/export/${episode.id}`}
            className="flex h-11 items-center justify-center gap-2 rounded-lg bg-[hsl(var(--accent))] text-sm font-medium text-[hsl(var(--accent-fg))] ${withImage === 0 ? 'opacity-40 pointer-events-none' : ''}"
            data-testid="export-zip"
            aria-disabled={withImage === 0}
            onClick={(e) => {
              if (withImage === 0) e.preventDefault();
            }}
          >
            📦 下载整集导出包（{withImage} 个镜头的分镜图 + 镜头表）
          </a>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() =>
                downloadText(`E${episode.index}-${episode.title}.md`, buildScriptMd(project, episode, shots))
              }
              disabled={shots.length === 0}
              className="flex h-10 items-center justify-center gap-2 rounded-lg border border-[hsl(var(--border-soft))] text-xs disabled:opacity-40"
              data-testid="export-script-md"
            >
              📝 下载剧本（Markdown）
            </button>
            <button
              type="button"
              onClick={() =>
                downloadText(`E${episode.index}-${episode.title}.txt`, buildScriptTxt(project, episode, shots))
              }
              disabled={shots.length === 0}
              className="flex h-10 items-center justify-center gap-2 rounded-lg border border-[hsl(var(--border-soft))] text-xs disabled:opacity-40"
              data-testid="export-script-txt"
            >
              📄 下载剧本（TXT）
            </button>
          </div>
          <p className="text-xs text-[hsl(var(--fg-muted))]">
            剧本含秒级时间轴（每镜头起止时间码，可在分镜 tab 调整每镜时长）——对应即梦生成视频的时长节奏。
          </p>
          <p className="text-xs leading-5 text-[hsl(var(--fg-muted))]">
            解压后按 E-S(-F) 编号顺序在即梦做图生视频（每行提示词已写进镜头表）；
            成品视频回 App 分镜 tab 对应镜头卡上传归档。
          </p>
          <button
            type="button"
            onClick={() => setPlayerOpen(true)}
            disabled={withVideo === 0}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-[hsl(var(--border-soft))] text-sm disabled:opacity-40"
            data-testid="export-play"
          >
            ▶️ 整集连播检查衔接（{withVideo} 个成品）
          </button>
          <DeliveryReview project={project} workId={workId} episodeId={episode.id} />
          {missing.length > 0 && (
            <p className="text-sm">待补成品镜头：{missing.join('、')}。可先连播预览，补齐后再合成整集。</p>
          )}
          <p className="text-xs">已设音色会按句调用配音服务，可能计费。未设音色的台词使用视频原声。</p>
          <button
            type="button"
            onClick={() => void mergeEpisode()}
            disabled={merging || !reviewed || withVideo === 0 || missing.length > 0}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[hsl(var(--accent))] text-sm font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
            data-testid="export-merge"
          >
            {merging ? '🎞 合成中（拼接+字幕+响度统一，约 1-2 分钟）…' : `🎞 合成整集成片（${withVideo} 个成品 · 自动字幕）`}
          </button>
          {merged && !merged.path && <p role="alert" className="text-sm">{merged.info}</p>}
          {lastPath && (
            <div className="rounded-lg border border-[hsl(var(--border-soft))] p-3">
              <p className="mb-2 text-xs text-[hsl(var(--fg-muted))]">
                {reviewed && merged?.path === lastPath ? `成片就绪（${merged.info}）` : '上次合成结果，请核对是否符合当前分镜'}
                {merged?.warnings?.map(w => <span key={w} className="block">{w}</span>)}
              </p>
              <video src={duanjuFileUrl(workId, lastPath)} controls playsInline className="aspect-[9/16] max-h-[70vh] w-full rounded-lg bg-black" data-testid="merged-video" />
              <a className="mt-2 inline-block text-sm underline" href={duanjuFileUrl(workId, lastPath)} download>下载成片</a>
            </div>
          )}
        </div>
      )}

      {/* 素材总览：项目全部生成素材统一浏览（大图/播放/下载） */}
      <AssetGallery workId={workId} project={project} />

      {/* 提示词速览（复制备用） */}
      {shots.length > 0 && (
        <details className="mt-6 rounded-xl border border-[hsl(var(--border-soft))] px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium">本集视频提示词汇总（点击展开）</summary>
          <div className="mt-3 space-y-3">
            {shots.map((s) => (
              <div key={s.id} className="rounded-lg border border-[hsl(var(--border-soft))] p-3">
                <p className="mb-1 text-xs font-medium text-[hsl(var(--fg-muted))]">
                  S{String(s.index).padStart(2, '0')} · {s.shotSize} · {s.cameraMove}
                </p>
                <pre className="whitespace-pre-wrap text-xs leading-5">{buildVideoPrompt(s, project)}</pre>
              </div>
            ))}
          </div>
        </details>
      )}

      {playerOpen && episode && (
        <EpisodePlayer workId={workId} shots={shots} onClose={() => setPlayerOpen(false)} />
      )}
    </div>
  );
}
