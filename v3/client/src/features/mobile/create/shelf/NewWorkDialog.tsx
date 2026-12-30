import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createWork } from '../../../../api/works';
import { listCharacters, listWorldbooks, listPresets } from '../../../../api/library';
import { attributeAssets } from '../../../misc/wizard/importAll';
import { defaultNovelSettings, initialChapterWords, type FormatType, type FandomType, type StoryTone, type WritingStyle } from '@shared/work';
import { DEFAULT_TARGET_EPISODES } from '@shared/duanju';
import type { PresetPromptOverrides } from '@shared/engine/prompt/preset-overrides';
import { GENRE_OPTIONS, type Genre } from '../../../bookshelf/genres';
import NewWorkOptions from '../../../bookshelf/NewWorkOptions';
import FandomFields from '../../../bookshelf/FandomFields';
import { BindingSelector, EMPTY_BINDINGS, EMPTY_OPTIONS, type Bindings, type BindingOptions } from '../../../bookshelf/BindingFields';
import NewWorkPresetGroups from '../../../workbench/preset/NewWorkPresetGroups';

const DUANJU_STYLES = ['动漫风', '3D 卡通', '写实', '国漫', '水墨'] as const;
/** 下拉样式（与桌面端建书弹窗同款；NewWorkOptions / BindingSelector / FandomFields 共用） */
const SELECT_CLASS = 'h-11 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 text-sm outline-none focus:border-[hsl(var(--accent))]';

export default function NewWorkDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  // 题材与桌面端建书共用 GENRE_OPTIONS（此前手机端硬编码 6 种，少「同人衍生」「自定义」）；默认仍为玄幻
  const [genre, setGenre] = useState<Genre>('xuanhuan');
  /** 模式：novel 默认 / duanju 短剧（创建后锁定，共识 D2） */
  const [mode, setMode] = useState<'novel' | 'duanju'>('novel');
  const [targetEpisodes, setTargetEpisodes] = useState(DEFAULT_TARGET_EPISODES);
  const [style, setStyle] = useState<string>(DUANJU_STYLES[0]);
  const [protagonists, setProtagonists] = useState('');
  /** 手写模式：创建后直达正文，自己写/粘贴，再用 AI 润色（novel 专属） */
  const [handwrite, setHandwrite] = useState(false);
  /** 写作风格 + 故事基调 + 内容形态（用户反馈 2026-11-24 / 11-26：与桌面端建书共用 NewWorkOptions） */
  const [writingStyle, setWritingStyle] = useState<WritingStyle>('default');
  const [format, setFormat] = useState<FormatType>('default');
  const [tones, setTones] = useState<StoryTone[]>(defaultNovelSettings.storyTones);
  const [customTone, setCustomTone] = useState('');
  /** 同人信息（题材=同人衍生时显示，与桌面端共用 FandomFields；随 settings 下发） */
  const [fandomSource, setFandomSource] = useState('');
  const [fandomType, setFandomType] = useState<FandomType | ''>('');
  const [fandomNotes, setFandomNotes] = useState('');
  /** 绑定（角色卡 / 世界书多选 + 主预设单选）：与桌面端建书共用 BindingSelector——不绑定主预设则资料页
   *  没有预设文风/情感基调/附加选项可选 */
  const [bindings, setBindings] = useState<Bindings>(EMPTY_BINDINGS);
  const [options, setOptions] = useState<BindingOptions>(EMPTY_OPTIONS);
  const [optionsFailed, setOptionsFailed] = useState(false);
  /** 建书时勾选的预设文风/基调条目（随 settings.presetPromptOverrides 下发，按书真实生效） */
  const [presetOverrides, setPresetOverrides] = useState<PresetPromptOverrides>({});
  const [busy, setBusy] = useState(false);
  /** 同人信息切片：题材=同人衍生时才下发（衍生类型未指定则不写） */
  const fandom = genre === 'fanfic' ? { fandomSource: fandomSource.trim(), ...(fandomType !== '' ? { fandomType } : {}), fandomNotes: fandomNotes.trim() } : {};

  // 资产选项并行拉取；单类失败降级为空列表（不阻塞建书）——短剧模式不消费绑定，跳过拉取
  useEffect(() => {
    let alive = true;
    if (mode === 'duanju') return undefined;
    Promise.all([listCharacters(), listWorldbooks(), listPresets()])
      .then(([characterIds, worldbookIds, presetId]) => {
        if (alive) setOptions({ characterIds, worldbookIds, presetId });
      })
      .catch(() => {
        if (alive) setOptionsFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [mode]);

  async function submit(): Promise<void> {
    const t = title.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      const work = await createWork(
        mode === 'duanju'
          ? { title: t, mode, genre, duanju: { targetEpisodes, style, protagonists: protagonists.trim() } }
          : {
              title: t,
              mode,
              genre,
              // 完整 settings 整体下发（server 严格校验）：题材 + 写作风格 + 内容形态 + 同人信息（与桌面端建书一致；
              // 此前手机端建书不传 settings，风格与形态恒为默认）
              settings: {
                ...defaultNovelSettings,
                genre,
                writingStyle,
                format,
                targetChapterWords: initialChapterWords(format),
                storyTones: tones,
                customStoryTone: customTone.trim(),
                // 建书时勾过的预设条目随书下发；没动过则不写，保留资料页 AI 预选的触发条件
                ...(Object.keys(presetOverrides).length > 0 ? { presetPromptOverrides: presetOverrides } : {}),
                ...fandom,
              },
              characterIds: bindings.characterIds,
              worldbookIds: bindings.worldbookIds,
              presetId: bindings.presetId,
            },
      );
      // 绑定的无归属素材补写归属（与桌面端建书一致）：后台执行不阻塞；短剧不消费绑定，跳过
      if (mode !== 'duanju') {
        void attributeAssets(work.id, { characterIds: bindings.characterIds, worldbookIds: bindings.worldbookIds });
      }
      if (mode === 'novel' && handwrite) navigate(`/m/work/${work.id}`);
      else {
        onClose(); // 创建成功即收起弹窗（整体测试实测：残留弹窗挡住书架）
        onCreated(work.id);
      }
    } catch {
      alert('创建失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="m-fade fixed inset-0 z-50 flex items-end bg-black/50 sm:items-center sm:justify-center" onClick={onClose}>
      <div
        className="m-sheet safe-bottom max-h-[88vh] w-full overflow-y-auto rounded-t-2xl bg-[hsl(var(--surface))] p-4 sm:max-w-sm sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-3 text-base font-semibold">新建作品</h2>
        <input
          data-testid="new-work-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={mode === 'duanju' ? '短剧名' : '书名'}
          className="mb-3 h-11 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 text-sm outline-none focus:border-[hsl(var(--accent))]"
        />
        {/* 模式二选（novel 默认；chat 模式走桌面端创建） */}
        <div className="mb-3 flex gap-2" role="radiogroup" aria-label="模式">
          {([['novel', '📖 小说'], ['duanju', '🎬 短剧']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              data-testid={`new-work-mode-${value}`}
              onClick={() => setMode(value)}
              className={`h-10 flex-1 rounded-lg border text-sm ${
                mode === value
                  ? 'border-[hsl(var(--accent))] bg-[hsl(var(--accent))]/10 text-[hsl(var(--accent))]'
                  : 'border-[hsl(var(--border-soft))] text-[hsl(var(--fg-muted))]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label="题材" data-testid="new-work-genres">
          {GENRE_OPTIONS.map((g) => (
            <button
              key={g.value}
              type="button"
              role="radio"
              aria-checked={genre === g.value}
              onClick={() => setGenre(g.value)}
              data-testid={`new-work-genre-${g.value}`}
              className={`h-8 rounded-full border px-3 text-xs ${
                genre === g.value
                  ? 'border-[hsl(var(--accent))] bg-[hsl(var(--accent))]/10 text-[hsl(var(--accent))]'
                  : 'border-[hsl(var(--border-soft))] text-[hsl(var(--fg-muted))]'
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>
        {mode === 'duanju' ? (
          <div className="mb-4">
            <div className="mb-2 flex flex-wrap gap-2" aria-label="画风">
              {DUANJU_STYLES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStyle(s)}
                  className={`h-8 rounded-full border px-3 text-xs ${
                    style === s
                      ? 'border-[hsl(var(--accent))] bg-[hsl(var(--accent))]/10 text-[hsl(var(--accent))]'
                      : 'border-[hsl(var(--border-soft))] text-[hsl(var(--fg-muted))]'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
            <div className="mb-2 flex items-center gap-2 text-xs text-[hsl(var(--fg-muted))]">
              目标集数
              <input
                type="number"
                min={1}
                max={200}
                value={targetEpisodes}
                onChange={(e) => setTargetEpisodes(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
                className="h-9 w-20 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2 text-center text-sm outline-none focus:border-[hsl(var(--accent))]"
              />
              集
            </div>
            <textarea
              value={protagonists}
              onChange={(e) => setProtagonists(e.target.value)}
              placeholder="主角设定：人数/身份/关系/外形（可留空后补）"
              rows={2}
              maxLength={2000}
              className="w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 py-2 text-sm outline-none placeholder:text-[hsl(var(--fg-muted))] focus:border-[hsl(var(--accent))]"
            />
          </div>
        ) : (
          <>
            <NewWorkOptions
              writingStyle={writingStyle}
              format={format}
              onStyleChange={setWritingStyle}
              onFormatChange={setFormat}
              tones={tones}
              customTone={customTone}
              onTonesChange={setTones}
              onCustomToneChange={setCustomTone}
              selectClass={SELECT_CLASS}
            />
            {/* 同人信息（题材=同人衍生时显示；与桌面端建书共用 FandomFields） */}
            {genre === 'fanfic' && (
              <FandomFields
                source={fandomSource}
                type={fandomType}
                notes={fandomNotes}
                onSourceChange={setFandomSource}
                onTypeChange={setFandomType}
                onNotesChange={setFandomNotes}
                selectClass={SELECT_CLASS}
              />
            )}
            {/* 绑定资源（角色卡 / 世界书 / 主预设，均可留空）：与桌面端建书共用 BindingSelector */}
            <BindingSelector
              bindings={bindings}
              options={options}
              optionsFailed={optionsFailed}
              onChange={(next) => {
                // 换了主预设：清掉上一个预设的勾选（覆盖表按预设条目计，跨预设不能沿用）
                if (next.presetId !== bindings.presetId) setPresetOverrides({});
                setBindings(next);
              }}
              selectClass="h-11 min-w-0 flex-1 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 text-sm outline-none focus:border-[hsl(var(--accent))]"
            />
            {bindings.presetId !== '' && (
              <NewWorkPresetGroups
                presetId={bindings.presetId}
                overrides={presetOverrides}
                onChange={setPresetOverrides}
                bookInfo={{ title: title.trim(), genre, storyTones: tones, customStoryTone: customTone.trim(), writingStyle, ...fandom }}
              />
            )}
          <label className="mb-4 flex items-center gap-2 text-xs text-[hsl(var(--fg-muted))]" data-testid="new-work-handwrite">
            <input type="checkbox" checked={handwrite} onChange={(e) => setHandwrite(e.target.checked)} />
            ✍️ 从手写开始（自己写/粘贴正文，再用 AI 润色）
          </label>
          </>
        )}
        <button
          type="button"
          data-testid="new-work-submit"
          disabled={!title.trim() || busy}
          onClick={() => void submit()}
          className="h-11 w-full rounded-lg bg-[hsl(var(--accent))] text-sm font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
        >
          {busy ? '创建中…' : handwrite ? '创建并开始手写' : '创建'}
        </button>
      </div>
    </div>
  );
}
