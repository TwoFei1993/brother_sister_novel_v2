/**
 * 新建作品的「同人衍生」原著信息（桌面建书弹窗与手机端建书弹窗共用；题材=同人衍生时由宿主挂载）。
 *
 * 用户需求 2026-11-22：软件要理解「同人」——原著信息随 settings 下发（fandomSource / fandomType /
 * fandomNotes），注入每次生成（忠于原著、禁止 OOC）。详细设定可后续录入世界书 / 角色卡。
 * 受控组件：值与 onChange 全部由宿主持有（宿主提交时拼进 settings，并喂给主预设的 AI 预选）。
 */
import { FANDOM_TYPE_LABELS, type FandomType } from '@shared/work';

interface Props {
  source: string;
  /** 衍生类型（'' = 未指定，不下发） */
  type: FandomType | '';
  notes: string;
  onSourceChange: (v: string) => void;
  onTypeChange: (v: FandomType | '') => void;
  onNotesChange: (v: string) => void;
  /** select 样式类（两端壳层传入——桌面与移动的输入框高度 / 配色一致，由各自主题决定；同 NewWorkOptions） */
  selectClass: string;
  /** option 样式类（可选，桌面端用于跟随主题） */
  optionClass?: string;
}

export default function FandomFields({
  source,
  type,
  notes,
  onSourceChange,
  onTypeChange,
  onNotesChange,
  selectClass,
  optionClass,
}: Props) {
  return (
    <div className="mb-4 rounded-lg border border-[hsl(var(--border-soft))] p-3" data-testid="new-work-fanfic">
      <p className="mb-2 text-xs text-[hsl(var(--fg-muted))]">
        同人创作：原著信息会注入每次生成（忠于原著、禁止 OOC）。详细设定可后续录入世界书/角色卡。
      </p>
      <label className="mb-2 block">
        <span className="mb-1 block text-xs text-[hsl(var(--fg-muted))]">原著名称</span>
        <input
          value={source}
          onChange={(e) => onSourceChange(e.target.value)}
          placeholder="如：某小说 / 某影视 / 某动漫"
          aria-label="原著名称"
          data-testid="new-work-fandom-source"
          maxLength={100}
          className="h-10 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 text-sm outline-none focus:border-[hsl(var(--accent))]"
        />
      </label>
      <label className="mb-2 block">
        <span className="mb-1 block text-xs text-[hsl(var(--fg-muted))]">衍生类型</span>
        <select
          value={type}
          onChange={(e) => onTypeChange(e.target.value as FandomType | '')}
          aria-label="衍生类型"
          data-testid="new-work-fandom-type"
          className={selectClass}
        >
          <option value="">未指定</option>
          {Object.entries(FANDOM_TYPE_LABELS).map(([v, label]) => (
            <option key={v} value={v} className={optionClass}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-[hsl(var(--fg-muted))]">同人要点（CP / 时间线 / 注意事项，可留空后补）</span>
        <textarea
          value={notes}
          onChange={(e) => onNotesChange(e.target.value)}
          placeholder="如：兄妹主线不变；时间线承接原作大结局"
          aria-label="同人要点"
          data-testid="new-work-fandom-notes"
          rows={2}
          maxLength={2000}
          className="w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 py-2 text-sm outline-none placeholder:text-[hsl(var(--fg-muted))] focus:border-[hsl(var(--accent))]"
        />
      </label>
    </div>
  );
}
