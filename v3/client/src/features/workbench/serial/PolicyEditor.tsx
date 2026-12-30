import {GraphEditor} from './graph/GraphEditor';
import {StoryEditor} from './StoryEditor';
import type {Policy} from '@shared/manuscript/policy';
export function PolicyEditor({value:p,change,hints}:{hints?:{id:string;desc:string}[];value:Policy;change:(p:Policy)=>void}){
  const rules=p.factRules??[];
  const voices=p.voices??[];
  const field='block w-full rounded border bg-transparent p-2';
  return <details className="my-3 rounded border p-3 text-sm">
    <summary>连载策略 · 人物认知、文风和模型分工</summary>
    <div className="space-y-3 pt-3">
      <p className="text-xs">同名人物使用本章及以前最近一条设定。保存记忆后生效。体检可识别“身份：捕快；已死亡；持有：玉佩”等状态。尚不知情可填“密道入口；玉佩来历”，人物获知时请添加新时间点并更新。</p>
      <details><summary>跨章事实约束（{rules.length}）</summary>
        <p>指定章节中出现禁用原文时，全书体检会标出首次出现的行号。严格模式会拦截冲突，开启模型复核后才会尝试修订。</p>
        {rules.map((rule,i)=><fieldset key={i} className="my-2 rounded border p-2">
          {(['from','until'] as const).map(k=><label key={k}>{k==='from'?'起始章':'结束章（留空至书末）'}
            <input type="number" min={1} className={field} value={rule[k]??''}
              onChange={e=>change({...p,factRules:rules.map((r,j)=>j===i?{...r,[k]:k==='until'&&!e.target.value?undefined:+e.target.value}:r)})}/></label>)}
          {(['forbid','reason','replacement'] as const).map(k=><label key={k}>{k==='forbid'?'禁用原文':k==='reason'?'正确事实与修订要求':'逐字替换为（可选，留空由模型判断）'}
            <input className={field} maxLength={k==='forbid'?50:k==='replacement'?80:180} value={rule[k]??''}
              onChange={e=>change({...p,factRules:rules.map((r,j)=>j===i?{...r,[k]:e.target.value}:r)})}/></label>)}
          {rule.forbid.trim()&&rule.replacement?.includes(rule.forbid.trim())&&
            <p role="alert">替换文字仍包含禁用原文，已停用本条逐字替换。请修改替换文字或留空交给模型复核。</p>}
          <button type="button" className="min-h-11" onClick={()=>change({...p,factRules:rules.filter((_,j)=>i!==j)})}>删除本条约束</button>
        </fieldset>)}
        <button type="button" className="min-h-11" disabled={rules.length>=40}
          onClick={()=>change({...p,factRules:[...rules,{from:1,forbid:'',reason:''}]})}>添加事实约束</button>
      </details>
      {p.people.map((r,i)=><fieldset key={i} className="space-y-1 rounded border p-2">
        <label>起始章<input type="number" min={1} className={field} value={r.from} onChange={e=>change({...p,people:p.people.map((a,j)=>i===j?{...a,from:+e.target.value}:a)})}/></label>
        {(['name','state','known','unknown'] as const).map((k,j)=><label className="block" key={k}>{['姓名','地点、关系、伤势、持有物','已经知道','尚不知情'][j]}
          <input className={field} maxLength={k==='name'?50:300} value={r[k]} onChange={e=>change({...p,people:p.people.map((a,t)=>i===t?{...a,[k]:e.target.value}:a)})}/></label>)}
        <button type="button" onClick={()=>change({...p,people:p.people.filter((_,j)=>i!==j)})}>移除这条设定</button>
      </fieldset>)}
      <button type="button" disabled={p.people.length>=40} className="rounded border p-2" onClick={()=>change({...p,people:[...p.people,{name:'',from:1,state:'',known:'',unknown:''}]})}>＋ 添加人物时间点</button>
      <details className="rounded border p-2">
        <summary>人物独立对白风格 · {voices.length} 条</summary>
        <p>每人可分阶段设定。取本章以前或当章最近的一条，同章以后填的为准。至少填一项说话特点。</p>
        {voices.map((v,i)=><fieldset className="my-2 space-y-1 rounded border p-2" key={i}>
          <legend>{v.name||'新角色'} · 第 {v.from} 章起</legend>
          <label>对白生效章<input className={field} type="number" min={1} value={v.from}
            onChange={e=>change({...p,voices:voices.map((r,j)=>i===j?{...r,from:+e.target.value}:r)})}/></label>
          {(['name','tone','habit','expression'] as const).map((key,k)=><label key={key} className="block">
            {['角色姓名','说话语气','口头习惯','表达特点或示例'][k]}
            <input className={field} maxLength={[50,100,100,200][k]} value={v[key]}
              placeholder={['如 林川','如 克制，生气时反而客气','如 偶尔说「先别急」','如 惜字如金，常用反问结束对话'][k]}
              onChange={e=>change({...p,voices:voices.map((r,j)=>i===j?{...r,[key]:e.target.value}:r)})}/>
          </label>)}
          <button type="button" onClick={()=>change({...p,voices:voices.filter((_,j)=>i!==j)})}>移除对白设定</button>
        </fieldset>)}
        <button className="rounded border p-2" type="button" disabled={voices.length>=40}
          onClick={()=>change({...p,voices:[...voices,{name:'',from:1,habit:'',tone:'',expression:''}]})}>添加对白设定</button>
      </details>
      <GraphEditor value={p} change={change}/>
      <StoryEditor hints={hints} value={p} change={change}/>
      <label className="block">个人文风样本或写作要求<textarea rows={3} className={field} maxLength={2000} value={p.style} onChange={e=>change({...p,style:e.target.value})}/></label>
      <p className="text-xs">复核默认用智谱 glm-5.3-flash。其他 GLM 型号也走智谱，其余型号沿用正文通道。修订由正文模型完成。自动复核可在模型设置关闭，调用可能计费。</p>
      {(['review','memory'] as const).map(k=><label key={k} className="block">{k==='review'?'复核':'记忆抽取'}模型<input placeholder={k==='review'?'glm-5.3-flash':'跟随正文'} className={field} maxLength={200} value={p[k]} onChange={e=>change({...p,[k]:e.target.value})}/></label>)}
      <label className="block">单次连写上限（0 不额外限制）<input className={field} type="number" min={0} max={50} value={p.limit} onChange={e=>change({...p,limit:+e.target.value})}/></label>
      <label><input type="checkbox" checked={p.strict} onChange={e=>change({...p,strict:e.target.checked})}/> 连续两次抽取失败、章纲遗漏或剧情因果疑点时暂停</label>
    </div>
  </details>
}
