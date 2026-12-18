import type { DuanjuProject, DuanjuShot } from '@shared/duanju';
import { parseStaging } from '../../lib/cost/stagingMap';

/** mini-label 字段：标签上置 10px，输入不再靠 placeholder 猜（可用性修正） */
export function Field({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-0.5 block text-[10px] uppercase tracking-wide text-[hsl(var(--fg-muted))]">{label}</span>
      {children}
    </label>
  );
}

export const inputCls =
  'w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2.5 py-1.5 text-[13px] outline-none focus:border-[hsl(var(--accent))]';


interface Props {
  shot: DuanjuShot;
  project: DuanjuProject;
  save: (patch: Partial<DuanjuShot>) => Promise<void>;
}

export function ShotFields({shot,project,save}: Props) {
  const staging = parseStaging(
    shot.staging,
    shot.characterIds.map((cid) => project.characters.find((c) => c.id === cid)).filter((c): c is NonNullable<typeof c> => !!c),
  );

  const zone = (names: string[], label: string, tone: string) =>
    names.length > 0 && (
      <span className={`rounded-md px-1.5 py-0.5 text-[10px] ${tone}`}>
        {label}：{names.join('、')}
      </span>
    );


  return <>
    <div className="mt-2 grid grid-cols-[5.5rem_1fr] gap-2">
      <Field label="剧本场号">
        <input type="number" min="1" step="1" className={inputCls} defaultValue={shot.scriptScene ?? ''}
          onBlur={e=>{
            if (!e.target.validity.valid) return e.target.reportValidity();
            const scriptScene = e.target.valueAsNumber || undefined;
            if (scriptScene !== shot.scriptScene) void save({scriptScene});
          }} />
      </Field>
      <Field label="声音（保留剧本音效原文）">
        <textarea rows={2} className={inputCls} defaultValue={shot.sound ?? ''}
          onBlur={e=>{if(e.target.value !== (shot.sound ?? '')) void save({sound:e.target.value});}} />
      </Field>
    </div>
    {shot.unresolvedCharacters?.map(name=>(
      <label key={name} className="mt-2 block text-xs">未匹配角色「{name}」
        <select className={inputCls} value="" onChange={e=>{
          const id=e.target.value;
          if(!id)return;
          void save({
            characterIds:id==='-' ? shot.characterIds : [...new Set([...shot.characterIds,id])],
            unresolvedCharacters:shot.unresolvedCharacters?.filter(n=>n!==name),
          });
        }}>
          <option value="">选择正确角色</option>
          {project.characters.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          <option value="-">确认本镜不出现此人</option>
        </select>
      </label>
    ))}
    {/* 动作对 */}
    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
      <Field label="动作起点">
        <input
          defaultValue={shot.actionStart}
          onBlur={(e) => e.target.value !== shot.actionStart && void save({ actionStart: e.target.value })}
          className={inputCls}
        />
      </Field>
      <Field label="动作终点">
        <input
          defaultValue={shot.actionEnd}
          onBlur={(e) => e.target.value !== shot.actionEnd && void save({ actionEnd: e.target.value })}
          className={inputCls}
        />
      </Field>
    </div>
    <div className="mt-2">
      <Field label="段末状态（跨镜衔接锚点：谁+在哪+姿态+道具）">
        <input
          defaultValue={shot.endState ?? ''}
          placeholder="例：李薇站在巷口路灯下侧身回望，手机还举在耳边"
          onBlur={(e) => e.target.value !== (shot.endState ?? '') && void save({ endState: e.target.value || undefined })}
          className={inputCls}
        />
      </Field>
    </div>
    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
      <Field label="人物站位">
        <input
          defaultValue={shot.staging}
          onBlur={(e) => e.target.value !== shot.staging && void save({ staging: e.target.value })}
          className={inputCls}
        />
      </Field>
      <Field label="台词说话人">
        <input
          key={shot.speaker}
          defaultValue={shot.speaker ?? ''}
          placeholder="多人请按台词顺序填 甲、乙、甲"
          onBlur={(e) => e.target.value !== (shot.speaker ?? '') && void save({ speaker: e.target.value || undefined })}
          title="H3 说话人绑定 (S1) 的数据源（并行轮 drama-skills P0-3）"
          className={inputCls}
        />
      </Field>
    </div>

    {/* 站位快览（零成本预检） */}
    {(staging.left.length > 0 || staging.center.length > 0 || staging.right.length > 0) && (
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5" data-testid="staging-map">
        {zone(staging.left, '左', 'bg-blue-500/15 text-blue-500')}
        {zone(staging.center, '中', 'bg-emerald-500/15 text-emerald-500')}
        {zone(staging.right, '右', 'bg-orange-500/15 text-orange-500')}
        {zone(staging.unknown, '未标', 'bg-[hsl(var(--bg))] text-[hsl(var(--fg-muted))]')}
      </div>
    )}

    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_7rem]">
      <Field label="台词">
        <input
          defaultValue={shot.dialog}
          onBlur={(e) => e.target.value !== shot.dialog && void save({ dialog: e.target.value })}
          placeholder="（无则留空）"
          className={inputCls}
        />
      </Field>
      <Field label="说话人">
        <select
          value={shot.speaker ?? ''}
          onChange={(e) => void save({ speaker: e.target.value || undefined })}
          className={inputCls}
          aria-label="说话人"
        >
          <option value="">请指定</option>
          {shot.speaker && <option value={shot.speaker}>{shot.speaker}</option>}
          {project.characters
            .filter((c) => shot.characterIds.includes(c.id))
            .map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
        </select>
      </Field>
    </div>

    <div className="mt-2">
      <Field label="画内文字">
        <input
          defaultValue={shot.onScreenText ?? ''}
          onBlur={(e) => e.target.value !== (shot.onScreenText ?? '') && void save({ onScreenText: e.target.value || undefined })}
          placeholder="手机屏幕/招牌/纸条上需逐字可读的文字（无则留空）"
          className={inputCls}
        />
      </Field>
    </div>

    {/* 出场角色 chips + 增选 */}
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {shot.characterIds.map((cid) => (
        <button
          key={cid}
          type="button"
          onClick={() => void save({ characterIds: shot.characterIds.filter((x) => x !== cid) })}
          title="点击移除"
          className="h-7 rounded-full bg-[hsl(var(--accent))]/15 px-2.5 text-xs text-[hsl(var(--accent))]"
        >
          {project.characters.find((c) => c.id === cid)?.name ?? '?'} ✕
        </button>
      ))}
      <select
        multiple={false}
        value=""
        onChange={(e) => {
          if (!e.target.value) return;
          const has = shot.characterIds.includes(e.target.value);
          void save({
            characterIds: has
              ? shot.characterIds.filter((x) => x !== e.target.value)
              : [...shot.characterIds, e.target.value],
          });
        }}
        aria-label="增选出场角色"
        className="h-7 rounded-full border border-dashed border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2 text-xs text-[hsl(var(--fg-muted))] outline-none"
      >
        <option value="">+ 出场角色…</option>
        {project.characters
          .filter((c) => !shot.characterIds.includes(c.id))
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
      </select>
    </div>

    {/* 关键道具 chips + 增选（P2-12：文字锚点注入帧/视频 prompt） */}
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {(shot.propIds ?? []).map((pid) => (
        <button
          key={pid}
          type="button"
          onClick={() => void save({ propIds: (shot.propIds ?? []).filter((x) => x !== pid) })}
          title="点击移除"
          className="h-7 rounded-full bg-amber-500/15 px-2.5 text-xs text-amber-600"
        >
          🎭 {project.props?.find((p) => p.id === pid)?.name ?? '?'} ✕
        </button>
      ))}
      <select
        multiple={false}
        value=""
        onChange={(e) => {
          if (!e.target.value) return;
          const cur = shot.propIds ?? [];
          const has = cur.includes(e.target.value);
          void save({
            propIds: has ? cur.filter((x) => x !== e.target.value) : [...cur, e.target.value],
          });
        }}
        aria-label="增选关键道具"
        className="h-7 rounded-full border border-dashed border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2 text-xs text-[hsl(var(--fg-muted))] outline-none"
      >
        <option value="">+ 关键道具…</option>
        {(project.props ?? [])
          .filter((p) => !(shot.propIds ?? []).includes(p.id))
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </select>
    </div>


  </>;
}
