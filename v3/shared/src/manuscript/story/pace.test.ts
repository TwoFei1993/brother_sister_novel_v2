import {expect,it} from 'vitest';
import {pace} from './pace';

// 契约说明：输入章节行，输出节奏提示；连续范围合并为一条，chapter 断言放宽为落在合并范围内。
// 阈值未在规范中定死（长句长度、近似度、窗口边界），测试只取无歧义区间：
// 长句≥24字 / 短句≤6字；近似改写用单词替换；窗口距4章算内、距6章算外；字数≥150达标、≤50不足。
interface Row{readonly chapter:number;readonly text:string}
type F=ReturnType<typeof pace>[number];
const row=(chapter:number,text:string):Row=>({chapter,text});
const rep=(s:string,n:number)=>Array.from({length:n},()=>s).join('');

const one=(fs:F[],kind:F['kind'],lo:number,hi:number)=>{
  const hit=fs.filter(f=>f.kind===kind&&f.chapter>=lo&&f.chapter<=hi);
  expect(hit).toHaveLength(1);
  const f=hit[0];
  if(!f)return;
  expect(f.detail.trim().length).toBeGreaterThan(0);
  if(f.line!==undefined)expect(f.line).toBeGreaterThanOrEqual(1);
};


// —— 语料：水文重复句（长、含行动、无冲突词）——
const water1='林川把那本旧账册从头到尾又抄了一遍，抄完之后还逐页核对了三遍。';
const water2='赵三坐在柜台后头一颗一颗数着铜钱，数完一遍又重新数了一遍。';
const water3='王婆把那些咸菜坛子一只一只搬上驴车，搬完还清点了两遍。';
// —— 语料：纯景物静态章（无对白、无人物行动，每章约150字以上）——
const scenery1='天色一直是沉沉的灰白，从清晨到午后没有一点变化。远山是一层青灰色的影子，静静地贴在雾气边上。院子里的石阶落满了枯黄的叶子，堆得又厚又匀。檐角的铜铃整日没有声响，风也停了很久。塘边的芦苇干枯着，灰白的颜色和泥土混在一起。井台四周结了一圈薄薄的青苔，湿滑而暗沉。墙头那丛枯草保持着同一个倾斜姿势。云层低低地压着，一直压到山脊上。';
const scenery2='夜里的月亮被云层裹着，只漏下一圈模糊的白晕。河水在桥下缓缓地淌，水面浮着零星的灯影。街口的灯笼早就熄了，青石板路湿漉漉地反着微光。更声隔着很远的距离传过来，又轻又钝。巷子深处黑沉沉的，窗户里没有一点亮。桥栏上的石狮子覆着薄薄的一层灰。天上的星子稀疏，隐在云后时隐时现。屋瓦上的霜色一直没有化开。';
const scenery3='清晨的雾铺在田埂上，久久不散。屋檐滴着水，一声一声落进石槽里。灶膛里的灰是冷的，烟囱没有烟。整条巷子都空着，门板一块也没有卸下来。狗没有叫，鸡也没有鸣。井绳垂在辘轳上，纹丝不动。院子中央那棵老槐树的影子淡得几乎看不见。天光一点点亮起来，却照不出多少暖意。';
// —— 语料：短景物（每章不足120字）——
const brief1='清晨的雾铺在田埂上，久久不散。屋檐滴着水，一声一声落进石槽里。灶膛里的灰是冷的，烟囱没有烟。';
const brief2='夜里的月亮被云层裹着，只漏下一圈白晕。街口的灯笼早就熄了，青石板路湿漉漉地反着微光。';
const brief3='院墙外那棵老槐树的影子淡得几乎看不见。井绳垂在辘轳上，纹丝不动。天光一点点亮起来，却照不出暖意。';
// —— 语料：冲突句与改写近似（单词替换）——
const C='林川和赵三为了那张地契再次爆发了激烈的争吵。';
const C2='林川和赵三为了那张地契又一次爆发了激烈的争吵。';
const D='兄妹俩为了那半亩水田的归属又一次吵得不可开交。';
const D2='兄妹俩为了那半亩水田的归属再次吵得不可开交。';
// —— 语料：普通行动+对白章（句句嵌章号，跨章不构成整句重复）——
const normal=(n:number):string=>
  `第${n}天清晨，林川闩好院门，牵着骡子驮上竹筐往镇上去。`+
  `「东街${n}号的账今天必须收回来。」他一路走一路盘算。`+
  `到了集市，他把${n}筐山货一样样摆开，围拢的买主很快付了钱。`+
  `日头偏西收了摊，天黑前赶回家，把${n}串铜钱数进木匣。`;

it('空输入与单章复合内容均不产生提示',()=>{
  expect(pace([])).toEqual([]);
  const fs=pace([row(7,rep(water1,4)+scenery1+normal(7)+C+C)]);
  expect(fs).toEqual([]);
});

it('重复句次数边界：连续两章各3次不报，4次起报',()=>{
  expect(pace([row(1,rep(water1,3)),row(2,rep(water1,3))])).toEqual([]);
  const fs=pace([row(5,rep(water1,4)),row(6,rep(water2,4))]);
  expect(fs).toHaveLength(1);
  one(fs,'连续水文',5,6);
});

it('短句刷屏与普通对白不误报',()=>{
  expect(pace([row(1,rep('他点点头。',8)),row(2,rep('他点点头。',8))])).toEqual([]);
  expect(pace([row(3,normal(3)),row(4,normal(4))])).toEqual([]);
});

it('缺章断开连续：孤立重复章不并入',()=>{
  const fs=pace([row(1,rep(water1,4)),row(2,rep(water2,4)),row(4,rep(water3,4))]);
  expect(fs).toHaveLength(1);
  one(fs,'连续水文',1,2);
});

it('空白章断开连续',()=>{
  expect(pace([row(1,rep(water1,4)),row(2,'   \n'),row(3,rep(water2,4))])).toEqual([]);
});

it('推进缓慢：两章不报，三章字数不足不报，恰三章达标报一条',()=>{
  expect(pace([row(1,scenery1),row(2,scenery2)])).toEqual([]);
  expect(pace([row(1,brief1),row(2,brief2),row(3,brief3)])).toEqual([]);
  const fs=pace([row(1,scenery1),row(2,scenery2),row(3,scenery3)]);
  expect(fs).toHaveLength(1);
  one(fs,'推进缓慢',1,3);
});

it('连续水文三章各含重复句，合并为一条',()=>{
  const fs=pace([row(1,rep(water1,4)),row(2,rep(water2,4)),row(3,rep(water3,4))]);
  expect(fs).toHaveLength(1);
  one(fs,'连续水文',1,3);
});

it('冲突重复：同章两遍不报',()=>{
  expect(pace([row(3,normal(3)+C+C)])).toEqual([]);
});

it('冲突重复：改写近似（再次→又一次）跨章报一条',()=>{
  const fs=pace([row(2,normal(2)+C),row(4,normal(4)+C2)]);
  one(fs,'冲突重复',2,4);
});

it('冲突重复：窗口内报、出窗不报',()=>{
  one(pace([row(1,normal(1)+C),row(5,normal(5)+C)]),'冲突重复',1,5);
  expect(pace([row(1,normal(1)+C),row(7,normal(7)+C)])).toEqual([]);
});

it('非冲突长句跨章整章重复不报',()=>{
  expect(pace([row(2,scenery1),row(3,scenery1)])).toEqual([]);
});

it('20章回归：四处提示，类别与合并范围正确，无多余提示',()=>{
  const book:Row[]=[
    row(1,normal(1)),
    row(2,rep(water1,4)+'「这账册抄了又抄。」林川头也不抬地应了一声。'),
    row(3,rep(water2,4)+'「数来数去还是这些。」赵三把算盘拨得噼啪作响。'),
    row(4,normal(4)),
    row(5,scenery1),row(6,scenery2),row(7,scenery3),
    row(8,normal(8)),
    row(9,normal(9)),
    row(10,normal(10)+C),
    row(11,normal(11)+C2),
    row(12,normal(12)),
    row(13,normal(13)),
    row(14,normal(14)),
    row(15,normal(15)+D),
    row(16,normal(16)),
    row(17,normal(17)),
    row(18,normal(18)),
    row(19,normal(19)+D2),
    row(20,normal(20)),
  ];
  const fs=pace(book);
  expect(fs).toHaveLength(4);
  one(fs,'连续水文',2,3);
  one(fs,'推进缓慢',5,7);
  one(fs,'冲突重复',10,11);
  one(fs,'冲突重复',15,19);
});
