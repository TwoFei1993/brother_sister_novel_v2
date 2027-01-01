import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {DuanjuProjectSchema} from '@shared/duanju';
import {adaptationProblems} from '@shared/continuity/quality/adaptation';
import {assembleEpisodeSource} from '../../../client/src/features/duanju/lib/pipeline/source';

// 只读本地网站实测导出。对照稿与自动稿必须使用同一份原文和梗概。
const [folder,alternate]=process.argv.slice(2);
assert(folder,'请传入相对 server 的实测目录，可另传单集对照稿的文件名');
const read=(file:string)=>readFile(join(resolve(folder),file),'utf8');
const project=DuanjuProjectSchema.parse(JSON.parse(await read('website-project.json')));
const output=DuanjuProjectSchema.parse(JSON.parse(await read('drama.json')));
assert(project.episodes.length>0);
assert.equal(output.episodes.length,project.episodes.length);
if(alternate)assert.equal(project.episodes.length,1,'多集项目不能共用同一份对照稿');
for(const episode of project.episodes){
  const index=episode.index;
  const matching=output.episodes.filter(item=>item.index===index);
  assert.equal(matching.length,1,'集号缺失或重复');
  const script=matching[0]!.script;
  const source=assembleEpisodeSource(project,episode).source?.text;
  assert(script?.trim()&&source?.trim(),'缺少剧本或小说切片');
  const check=(text:string)=>adaptationProblems(text,source,episode.synopsis);
  console.log('第'+index+'集，自动稿',check(script));
  if(alternate){
    const edited=await read(alternate);
    assert(edited.trim(),'对照稿为空');
    console.log('第'+index+'集，对照稿',check(edited));
  }
}
