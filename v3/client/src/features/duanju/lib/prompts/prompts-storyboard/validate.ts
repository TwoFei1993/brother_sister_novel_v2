/**
 * 分镜环节 · 拆镜头结果机检（从 prompts-storyboard.ts 拆出）
 * validateStoryboardIssues：纯规则零成本校验（时长带宽 / 格字数 / 切镜密度 / 微计量 / 纯心理独白 /
 * endState 缺失 / 对白预算 / 裸情绪词 / H3 必崩运镜 / 钩子密度），返回人话警告列表，不阻塞写入。
 */
import type { DuanjuShot } from '@shared/duanju';
import { BARE_EMOTION_RE, DANGEROUS_CAMERA } from '../prompts-video-guardrails';

/**
 * 拆镜头结果机检（A4，参照 H3 官方 H1-H12 的可自动化子集）。
 * 纯规则零成本；返回人话警告列表（空 = 通过）。不阻塞写入——供 UI 提示与调试。
 */
export function validateStoryboardIssues(shots: DuanjuShot[]): string[] {
  const issues: string[] = [];
  shots.forEach((s, i) => {
    const tag = `S${s.index ?? i + 1}`;
    if (s.durationSec !== undefined && (s.durationSec < 4 || s.durationSec > 15)) {
      issues.push(`${tag} 时长 ${s.durationSec}s 超出 4-15s 建议带宽（单镜超 15s 生成慢且易漂）`);
    }
    (s.gridParts ?? []).forEach((p, j) => {
      const len = p.length;
      if (len > 0 && (len < 20 || len > 120)) issues.push(`${tag} 第 ${j + 1} 格 ${len} 字，超出 20-120 字带宽`);
      // 段内切镜（快切单元口径：≤124 帧的单元至多 1 个切点、2 镜）：单格内出现 2 个以上切点才提示
      const cuts = p.match(/切到|切至|镜头切|画面一转|切换到|镜头转到/g)?.length ?? 0;
      if (cuts >= 2) {
        issues.push(`${tag} 第 ${j + 1} 格含 ${cuts} 处切镜描述——快切单元至多 1 个切点（2 镜），更多切点会急促且后半段脸漂，请拆成独立镜头`);
      }
      // 不可执行微计量（反例 F）：厘米/毫米/百分秒无法映射到画面尺度；角度（如「前倾 45 度」）属动力链+几何写法，放行
      if (/\d+(\.\d+)?\s*(厘米|公分|毫米)/.test(p) || /\d+\.\d+\s*秒/.test(p)) {
        issues.push(`${tag} 第 ${j + 1} 格含厘米/毫米/百分秒级微计量——模型无法执行，请改写为可见锚点间的相对位移与接触事实`);
      }
    });
    // 纯心理独白（反例 G）：全格心理词主导且无可见动作——模型会随机编造动作填空
    const PSY = /想起|意识到|回忆起|下定决心|心中|内心|暗想/;
    const ACT = /走|跑|站|坐|抬|放|推|拉|转|握|按|看|盯|转身|伸手|迈|停|举|挥|斩|刺|递|接|挡|躲|退|冲|逃|喊|说|开口/;
    const partsAll = s.gridParts ?? [];
    if (partsAll.length > 0 && partsAll.every((p) => PSY.test(p) && !ACT.test(p))) {
      issues.push(`${tag} 四格全是心理活动描述（无可见画面事件）——请落到可见目光、接触、位移或画外音时间线`);
    }
    // 跨镜衔接锚缺失（VID-20）：endState 是下一镜起点一致性的唯一权威
    if (!s.endState?.trim()) {
      issues.push(`${tag} 缺 endState——下一镜起点一致性与续接锚依赖它，请在镜头卡补「谁+在哪+姿态+道具状态」`);
    }
    // 对白预算（drama-skills P0-5）：H3 中文约 4.1 可发声字/秒，首帧模式开口延迟 1.3-2.4s 取 2s 中值
    const dialog = s.dialog ?? '';
    const speakable = dialog.replace(/[，。！？、…—\s,!?."'「」『』：""]+/g, '').length;
    if (speakable > 0 && s.durationSec !== undefined) {
      const capacity = Math.floor((s.durationSec - 2) * 4.1);
      if (capacity > 0 && speakable > capacity) {
        issues.push(`${tag} 台词 ${speakable} 字超出 ${s.durationSec}s 镜头容量（约 ${capacity} 字——开口等待 2s + 4字/秒），会赶词或尾句截断；建议拆镜、加时长或精简台词`);
      } else if (capacity <= 0) {
        issues.push(`${tag} 台词 ${speakable} 字但时长仅 ${s.durationSec}s（开口等待后无发声窗口）——必须加时长或拆镜`);
      }
    }
    if (dialog.trim() && !s.speaker) {
      issues.push(`${tag} 有台词但未标说话人——视频口型/声线绑定需要 speaker，请在镜头卡补填`);
    }
    // 裸情绪词（2026-12-08 调研）：情绪词是结论不是画面——引擎会兜底转译为微表情，但分镜仍应写可见细节
    const emotionHit = [s.actionStart ?? '', s.actionEnd ?? '', ...(s.gridParts ?? [])].find((t) => BARE_EMOTION_RE.test(t));
    if (emotionHit) {
      issues.push(`${tag} 含裸情绪词（如「${(emotionHit.match(BARE_EMOTION_RE) ?? [''])[0]}」）——请改写为可见肌肉/视线/呼吸细节（引擎会兜底转译，但源描述越具体生成越稳）`);
    }
    // H3 必崩运镜（官方 skill 禁用项）：360°环绕/剧烈震动/急速变焦必崩——机检提示，引擎侧另有收敛
    const camHit = DANGEROUS_CAMERA.find(([re]) => re.test(s.cameraMove ?? ''));
    if (camHit) {
      issues.push(`${tag} 运镜「${s.cameraMove}」是 H3 必崩项（360°环绕/剧烈震动/急速变焦）——已自动收敛为「${camHit[1]}」，建议在镜头卡直接改`);
    }
    // 时长缺失：拆段/估算/拼接全部依赖 durationSec
    if (s.durationSec === undefined) {
      issues.push(`${tag} 未标时长——请补填（4-15s 带宽）`);
    }
  });
  // 钩子密度自检（B1）：每 3 个连续镜头至少 1 个强钩子（reveal/reversal/callback），首末镜必带
  const STRONG = ['reveal', 'reversal', 'callback'];
  const hooks = shots.map((s) => s.hookType ?? '');
  for (let i = 0; i + 2 < hooks.length; i++) {
    if (!hooks.slice(i, i + 3).some((h) => STRONG.includes(h))) {
      issues.push(`S${shots[i + 2]?.index ?? i + 3} 前 3 镜无强钩子（reveal/reversal/callback）——完播率风险，建议补一个`);
      i += 2;
    }
  }
  if (hooks.length > 1) {
    if (!STRONG.includes(hooks[0]!)) issues.push('首镜未带强钩子——开场留人位，建议 reveal 或 reversal');
    if (!STRONG.includes(hooks.at(-1)!)) issues.push('末镜未带强钩子——建议 callback 回收或悬念钩下集');
  }
  return issues;
}
