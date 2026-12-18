import { expect, it } from 'vitest';
import { inspectNovel, inspectShots } from '../../services/quality/offline';

it('首尾空白和章名不掩盖重复正文，忽略非章节消息', () => {
  const r = inspectNovel([
    {role:'assistant', chapter:{index:1}, content:'# 开头\n同一段正文'},
    {role:'user', content:'继续'},
    {role:'assistant', chapter:{index:3}, content:'# 结局\n 同一段正文 '},
  ], {summaryUpTo:4});
  expect(r).toMatchObject({chapters:2, discontinuities:1, duplicates:1, invalidCursor:1});
});

it('检查有问题的角色、场景、定妆图引用，不误判空镜', () => {
  const r = inspectShots({
    characters:[{id:'a', profile:'学生', sheetImages:[], refImageId:'gone'}],
    scenes:[{id:'b', spec:'教室'}],
    shots:[{characterIds:['x'], sceneId:'missing'}, {characterIds:[], sceneId:'b'}],
  });
  expect(r).toMatchObject({shots:2, invalidCharacter:1, invalidScene:1, invalidPortrait:1});
});
