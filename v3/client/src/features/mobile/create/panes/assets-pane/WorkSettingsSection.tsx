/**
 * 手机资料页「作品设定」摘要区（从 ../AssetsPane.tsx 拆出）：展示题材/核心矛盾/力量体系/基调；纯展示，无 hook
 */
import type { Work } from '@shared/work';

export function WorkSettingsSection({ settings }: { settings: Work['settings'] }) {
  const s = settings;
  return (
    <section className="rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] p-4">
      <h2 className="mb-2 text-sm font-semibold">作品设定</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs leading-5">
        <dt className="text-[hsl(var(--fg-muted))]">题材</dt>
        <dd>{s.subGenre || s.genre}</dd>
        <dt className="text-[hsl(var(--fg-muted))]">核心矛盾</dt>
        <dd className="whitespace-pre-wrap">{s.coreConflict || '—'}</dd>
        <dt className="text-[hsl(var(--fg-muted))]">力量体系</dt>
        <dd className="whitespace-pre-wrap">{s.powerSystem || '—'}</dd>
        <dt className="text-[hsl(var(--fg-muted))]">基调</dt>
        <dd>{s.storyTones.join(' / ') || '—'}</dd>
      </dl>
    </section>
  );
}
