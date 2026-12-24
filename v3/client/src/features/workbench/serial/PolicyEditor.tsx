import {GraphEditor} from './graph/GraphEditor';
import {StoryEditor} from './StoryEditor';
import type {Policy} from '@shared/manuscript/policy';
export function PolicyEditor({value:p,change,hints}:{hints?:{id:string;desc:string}[];value:Policy;change:(p:Policy)=>void}){
  const voices=p.voices??[];
  const field='block w-full rounded border bg-transparent p-2';
  return <details className="my-3 rounded border p-3 text-sm">
    <summary>连载策略 · 人物认知、文风和模型分工</summary>
    <div className="space-y-3 pt-3">
      <p className="text-xs">同名人物使用本章及以前最近一条设定。保存记忆后生效。体检可识别“身份：捕快；已死亡；持有：玉佩”等状态。尚不知情可填“密道入口；玉佩来历”，人物获知时请添加新时间点并更新。</p>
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
      <p className="text-xs">沿用正文通道，模型 ID 留空跟随正文。复核需在模型设置开启，调用可能计费。</p>
      {(['review','memory'] as const).map(k=><label key={k} className="block">{k==='review'?'复核和修订':'记忆抽取'}模型<input className={field} maxLength={200} value={p[k]} onChange={e=>change({...p,[k]:e.target.value})}/></label>)}
      <label className="block">单次连写上限（0 不额外限制）<input className={field} type="number" min={0} max={50} value={p.limit} onChange={e=>change({...p,limit:+e.target.value})}/></label>
      <label><input type="checkbox" checked={p.strict} onChange={e=>change({...p,strict:e.target.checked})}/> 连续两次抽取失败、章纲遗漏或剧情因果疑点时暂停</label>
    </div>
  </details>
}
