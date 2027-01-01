import {excerpt,type Passage} from './passages';

const face=/(?:^|[，：、“「"\s])(?:只是|都|我的?)?(?:脸(?:部)?(?:不(?:要|能|用)?|别)(?:画|拍|照|露)|(?:不要|不许|别|不)(?:画|拍|照|露)(?:我的?)?(?:正)?脸|脸不要[。！”])/;
const indirect=/(?:没有答应|没答应|不愿意?|不肯|未同意|没有同意|不同意|拒绝)/;

/** 只处理单一主体的拒绝。指代、缩略回答和换称谓只能提供线索，不能自动判为同一人。 */
export function refusalEvidence(step:string,lines:string[]){
  const parsed=/^([\p{Script=Han}]{2,10}?)(拒绝|不愿意?|不肯|不同意)([\p{Script=Han}]{2,40})$/u.exec(step);
  if(!parsed)return;
  const actor=parsed[1]!,action=parsed[3]!.replace(/^(?:亲自|再|继续)/,'');
  if(actor.length>4&&!/一[个位名][\p{Script=Han}]{1,4}$/u.test(actor))return;
  if(action.length<2||/(?:没有|没|未|不|并非|并不|是否|并未)$/.test(actor))return;
  const verb=action.slice(0,2);
  const short=/^(?:拿出|交出|卖掉|借出|签署|交还|收下|归还|接受|上交|打开)/.test(action)
    ?new RegExp('不'+verb[0]+'(?:了)?[。，！”；]'):undefined;
  const passages:Passage[]=[];
  for(const [i,line] of lines.entries()){
    for(const sentence of line.matchAll(/[^。！？!?；]+[。！？!?；]?/g)){
      const s=sentence[0];
      if(/[？?]$/.test(s))continue;
      const exact=s.indexOf(step);
      if(exact>=0&&!/(?:并非|不是|没有|如果|假如|要是|否认|是否|未必|别让|阻止)$/.test(s.slice(0,exact)))
        return {step,...excerpt(lines,i,sentence.index+exact,step.length)};
      if(passages.length>=4)continue;
      const start=s.indexOf(actor);
      const named=start>=0?s.slice(start+actor.length,start+actor.length+36):'';
      const ellipsis=short?.test(named)&&!/[，,].*[：:]|问|听见|转述|并非|不是/.test(named);
      const decision=indirect.exec(s);
      const possible=decision&&!/(?:并非|不是|没有|并未|不|没|未|否认)$/.test(s.slice(0,decision.index))
        &&s.slice(decision.index+decision[0].length).startsWith(verb)
        &&(start>=0||action.length>2&&s.slice(decision.index).includes(action.at(-1)!));
      const refusal=action==='露脸'?face.exec(s):null;
      const pos=ellipsis?start:possible?decision.index:refusal?.index;
      if(pos===undefined||passages.at(-1)?.line===i+1)continue;
      passages.push(excerpt(lines,i,sentence.index+pos,36));
    }
  }
  return passages.length?{step,passages}:{step};
}
