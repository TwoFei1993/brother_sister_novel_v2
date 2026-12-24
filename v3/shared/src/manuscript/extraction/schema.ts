import {z} from 'zod';

const field=(max:number,min=1)=>z.string().trim().min(min).max(max).regex(/^[^\r\n]*$/);
const chapter=z.number().int().positive();
const quote=field(160,2);
const name=field(50);
const anchor={chapter,quote};
export const suggestionSchema=z.discriminatedUnion('kind',[
  z.strictObject({...anchor,kind:z.literal('alias'),name,alias:name,role:z.enum(['化名','称谓','伪装'])}),
  z.strictObject({...anchor,kind:z.literal('knowledge'),name,source:field(50,0),fact:field(120)}),
  z.strictObject({...anchor,kind:z.literal('cause'),cause:field(80,2),due:chapter,effect:field(80,2),effectQuote:quote}),
  z.strictObject({...anchor,kind:z.literal('hint'),desc:field(150)}),
]).refine(s=>s.kind==='alias'?s.name!==s.alias:s.kind==='knowledge'?s.name!==s.source:
  s.kind!=='cause'||(s.chapter<s.due&&s.cause!==s.effect));
export type Suggestion=z.infer<typeof suggestionSchema>;
export type EvidenceRow={chapter:number;text:string;excerpt:string};
export const verifiedSchema=z.strictObject({item:suggestionSchema,line:chapter,effectLine:chapter.optional()});
export type Verified=Suggestion & {line:number;effectLine?:number};
export const decisionSchema=z.strictObject({
  revision:z.number().int().nonnegative(),fingerprint:z.string().length(64),
  index:z.number().int().min(0).max(7),accept:z.boolean(),
});
export type Decision=z.infer<typeof decisionSchema>;
