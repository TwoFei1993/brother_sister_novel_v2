import {expect,it} from 'vitest';
import {aiVersion} from '@shared/message';
import {ranking} from './BookReport';

it('自动选中、明确采纳与旧稿分开统计',()=>{
  const v={...aiVersion('第一稿','v1'),generator:'x/a',inputChars:100,review:{status:'accepted' as const,issues:[],target:3000}};
  const next={...v,generator:'x/b',review:{...v.review,status:'checked' as const}};
  const stats=ranking([{swipeId:1,swipes:[v,next]},{swipeId:0,swipes:[v,aiVersion('旧稿','v0')]}]);
  expect(stats).toHaveLength(2);
  expect(stats[0]).toEqual(['x/a',expect.objectContaining({total:2,active:1,accepted:1,acceptedChars:3})]);
  expect(stats[1]).toEqual(['x/b',expect.objectContaining({total:1,active:1,accepted:0})]);
});