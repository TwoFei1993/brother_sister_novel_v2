/**
 * 武戏分镜机检（2026-12-09 兰若寺 S2 夜叉战斗样片实测固化，memory: fight-scene-sample-lessons）。
 * 纯规则零成本、不阻塞写入；只检查打斗镜，返回人话提示（空 = 通过）。
 *
 * 实测出的五类崩坏：
 * 1 长单元稀释：8 秒塞 4 个动作 → 模型做完主冲击就站桩。武戏单元要 ≤5 秒，一单元一个动作。
 * 2 静态落点：段末写「收剑回到弓步」→ 后半段整段定格。末态要写成仍在运动。
 * 3 离场出画：写「跃入阴影」却没给画内落点 → 角色被画框切出。要写 蹲伏→蹬地→腾空弧线→落进画内暗处。
 * 4 特效色：写「鬼火/惨绿」→ 角色整身变绿半透明、旁人衣服被染绿。特效色写具体物理（橙红火星、灰白细烟）。
 * 5 角色没建档：站位文字里提到的名字没挂进 characterIds → 被画成路人（夜叉被画成书生）。
 */
import type { DuanjuCharacter, DuanjuShot } from '@shared/duanju';
import { FIGHT_RE } from './prompts/prompts-video-fight';

/** 武戏单元时长上限（秒）：>5.2 秒后半段站桩（实测 8 秒 5/10，拆 3-5 秒单元 6-7/10；5.2 秒=124 帧，写 3 个分秒镜头可用，243 帧+打斗 LoRA 会爆显存） */
export const FIGHT_MAX_SEC = 5.2;
/** 帧通道人物参考槽数：超过只能靠文字描述 */
export const FRAME_CHAR_REF_SLOTS = 2;

const FX_COLOR_RE = /鬼火|惨绿|绿火|绿光|绿雾|绿色烟|绿焰/;
const EXIT_RE = /跃入|跃出|跃向|冲出|奔出|飞出|逃出|逃离|遁入|消失在/;
const LANDING_RE = /落向|落入|落在|没入|吞没|廊柱|暗处|阴影里|暗影/;
const STATIC_END_RE = /收剑|站定|定格|回到弓步|保持.{0,4}(姿势|站姿|不动)/;
/** 慢动作措辞：模型会把整段动作拉长、世界变慢（h3-fight / Work-Fisher 共同禁忌） */
const SLOWMO_RE = /慢动作|慢镜头|缓慢|慢慢|缓缓|减速|放慢|升格/;
/** 前景物体被扫断：模型画成一根黑条横穿镜头前景、遮挡关键动作约 2 秒（2026-12-09 兰若寺 S2 实测） */
const FOREGROUND_BREAK_RE = /(扫断|砍断|劈断|击断|打断|拦腰斩断).{0,4}(廊柱|柱子|立柱|门柱|横梁)/;
/** 对手还手词：整段一个都没有 = 单方面挨打 */
const COUNTER_RE = /反击|还手|反扑|反手|回击|反拍|反撩|反斩|反抓|格挡|硬挡|接住|拆招|闪避|让过|避开|躲/;

export function checkFightShots(shots: DuanjuShot[], characters: Pick<DuanjuCharacter, 'id' | 'name'>[] = []): string[] {
  const issues: string[] = [];
  for (const s of [...shots].sort((a, b) => a.index - b.index)) {
    const parts = s.gridParts ?? [];
    const text = [...parts, s.actionStart ?? '', s.actionEnd ?? ''].join(' ');
    if (!FIGHT_RE.test(text)) continue;
    const tag = `S${s.index}`;
    if (s.durationSec !== undefined && s.durationSec > FIGHT_MAX_SEC) {
      issues.push(`${tag} 是武戏但时长 ${s.durationSec}s——模型做完主冲击就站桩，武戏拆成 ≤${FIGHT_MAX_SEC} 秒的单元，一个单元一个动作（建议 3 秒）`);
    }
    if (FX_COLOR_RE.test(text)) {
      issues.push(`${tag} 武戏写了鬼火/绿色特效——会让角色整身变绿半透明，特效色改写具体物理（橙红火星、灰白细烟）`);
    }
    if (SLOWMO_RE.test(text)) {
      issues.push(`${tag} 武戏写了慢动作/缓慢——模型会把动作拉长、整段变拖，删掉；节奏靠动作密度（每 0.5–1 秒一个新动作）`);
    }
    if (FOREGROUND_BREAK_RE.test(text)) {
      issues.push(`${tag} 武戏写了「扫断廊柱/柱子」——会被画成黑条横穿前景遮挡动作；破坏物改成背景里固定的石灯笼/木架，人和镜头之间不放东西`);
    }
    if (!COUNTER_RE.test(text)) {
      issues.push(`${tag} 武戏里没有对手还手/格挡/闪避——单方面挨打显得站桩；每个镜头对手至少 2 次主动应对（反击、格挡、闪避）`);
    }
    if (EXIT_RE.test(text) && !LANDING_RE.test(text)) {
      issues.push(`${tag} 有角色离场但没写画内落点——会被画框切出；写成蹲伏→蹬地→腾空弧线→落进画内的暗处`);
    }
    const last = parts[parts.length - 1] ?? '';
    if (STATIC_END_RE.test(last)) {
      issues.push(`${tag} 武戏段末是静态落点（收剑/站定）——后半段会整段定格，末态写成仍在运动（后滑、踉跄、追击）`);
    }
    const mentioned = characters.filter((c) => c.name && `${text} ${s.staging ?? ''}`.includes(c.name) && !(s.characterIds ?? []).includes(c.id));
    if (mentioned.length > 0) {
      issues.push(`${tag} 文字里出现 ${mentioned.map((c) => c.name).join('、')} 但没挂进本镜角色——会被画成路人，先建角色档案再挂上`);
    }
    if ((s.characterIds ?? []).length > FRAME_CHAR_REF_SLOTS) {
      issues.push(`${tag} 有 ${(s.characterIds ?? []).length} 个角色，帧通道只有 ${FRAME_CHAR_REF_SLOTS} 个人物参考槽——多出的角色只靠文字，档案外貌要写足`);
    }
  }
  return issues;
}
