// 仅判断单个分句的叙事语境，具体人物与事件由 facts.ts 识别。
const uncertain=/如果|假如|假使|若是|倘若|要是|假设|万一|或许|也许|据说|听说|听闻|据传|传闻|传言|谣言|相传|仿佛|似乎|好像|以为|怀疑/;
const past=/回忆|回想|记得|想起|当年|昔日|曾经|从前|梦见|梦里|梦中|梦到|梦境|幻觉|幻想|[一二三四五六七八九十百千\d]+年前/;
const negation=/没有|并未|尚未|从未|没能|不会|不曾|不是|未曾|不可能|未死|没死|没拿|没说|未能|未必|并非|不知|没走|没去|没把|未曾见/;
export function isCurrent(clause:string):boolean{
  const text=clause.trim();
  if(!text||/^[“「『"'‘]/.test(text)||/[?？]|[吗么呢][。！!…]*$/.test(text))return false;
  return !uncertain.test(text)&&!past.test(text)&&!negation.test(text);
}
