/**
 * library 资产通用 CRUD 工厂（Task 6）：一处实现，四类资产复用（DRY）。
 *
 * 每个资产 = 一个 JSON 文件（<id>.json），GET list 浅列表、GET :id 全量、
 * POST 服务端生成 uuid、PATCH 顶层字段合并 + 全量重校验、DELETE 幂等。
 * id 用于拼文件路径，必须过白名单正则，杜绝路径穿越。
 *
 * 并发：PATCH / DELETE / POST 的空卡自愈都是读-改-写，一律进资产级写锁
 * （asset:<目录>:<id>，见 asset-files.ts）锁内重读再写——writeJsonAtomic 只保证文件
 * 不写坏，不保证不丢更新；PATCH 与 DELETE 同锁，杜绝「PATCH 读到 → DELETE 删掉 →
 * PATCH 写回复活」。DELETE 还会级联清理附属文件（角色卡 .png、短剧资产图片目录）。
 */
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';
import { Router } from 'express';
import type { z, ZodTypeAny } from 'zod';

import { deleteFile, listDir, readJson, writeJsonAtomic } from '../../storage/store';
import { logger } from '../../middleware/logger';
import { withWorkLock } from '../../middleware/writer';
import { HttpError, formatZodError, zodBody } from '../../middleware/validate';
import { CorruptWorkError, referencingWorks, type Folder } from '../../services/quality/references';
import { assetLockKey, companionPaths, removeCompanions } from './asset-files';

// ---------- 数据目录 ----------

// server/ 根（与 main.ts 同基准，env DATA_DIR 相对路径语义一致）
const SERVER_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** library 资产子目录绝对路径：DATA_DIR/<sub>（每请求求值，测试注入 env 即生效） */
export function libraryDir(sub: string): string {
  return resolve(SERVER_ROOT, process.env.DATA_DIR ?? '../data', sub);
}

// ---------- id 安全校验 ----------

/** 合法 id 字符集：uuid 由字母数字与连字符组成（同时天然拒绝 / \ .. 等穿越片段） */
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

// ---------- 泛型工厂 ----------

export interface CrudOptions<Asset extends { id: string; name: string; createdAt?: number }> {
  /** 资产子目录解析器（每请求求值） */
  dirOf: () => string;
  /** 完整资产 schema（含 id 字段；POST 时自动 omit，PATCH 时自动 partial）。
   *  input 允许 unknown：schema 带 z.default（如 ItemAsset.owner）时输入类型与输出类型不同 */
  schema: z.ZodType<Asset, z.ZodTypeDef, unknown>;
  /** 错误消息中的资源名（如"角色卡"） */
  label: string;
  /** 浅列表附加字段（如预设的 tags——风格挂载推荐需要；默认只回 id/name/createdAt） */
  extraListFields?: (asset: Asset) => Record<string, unknown>;
  /**
   * POST 按 name 幂等（深度测试报告缺陷「批量导入失败重试产生重复卡」）：
   * 已存在同名资产时直接返回既有资产（200，无新文件落盘），否则照常 201 新建。
   * 客户端以 200/201 区分「既有/新建」；仅对 name 天然唯一的资产类（角色卡）开启。
   * upgradeEmptyByName：空卡自愈——幂等命中且既有资产内容为空（card.data.description 空）
   * 而新请求带完整内容时，用新内容升级既有资产（生产实证：早期建卡路径只写名字产生
   * 空卡钉子户，后续完整导入被幂等挡回永远填不上——65 张空卡案例）。仅角色卡类开启。
   */
  idempotentByName?: boolean;
  /** 空卡自愈开关（仅角色卡类开启，见 idempotentByName 注释） */
  upgradeEmptyByName?: boolean;
}

/** 同名命中后的锁内结果：upgraded=用新内容升级了既有资产；否则原样返回既有资产 */
interface NameHit<Asset> {
  upgraded: boolean;
  asset: Asset;
}

/**
 * 生成某类资产的标准 CRUD 子路由：
 * GET /（浅列表 [{id,name}]）、GET /:id、POST /、PATCH /:id、DELETE /:id。
 */
export function crudRouter<Asset extends { id: string; name: string; createdAt?: number }>(
  opts: CrudOptions<Asset>,
): Router {
  const { dirOf, label } = opts;
  // ZodType 层面只保证"能校验出 Asset"；omit/partial 需要对象形态，此处收敛为一次内部转型
  const objectSchema = opts.schema as unknown as z.ZodObject<Record<string, ZodTypeAny>>;
  const createSchema = objectSchema.omit({ id: true }); // id 服务端生成，客户端传入即 400
  const patchSchema = createSchema.partial(); // PATCH：顶层字段可选，合并后全量重校验

  const fileOf = (id: string): string => join(dirOf(), `${id}.json`);
  /** 资产级写锁（key 见 asset-files.ts；目录每请求求值，与 dirOf 同步） */
  const lockOf = (dir: string, id: string) => assetLockKey(libraryDir('.'), dir, id);

  /** id 白名单校验：非法即按"不存在"处理（不泄露路径语义） */
  function assertId(raw: unknown): string {
    const id = String(raw);
    if (!ID_PATTERN.test(id)) throw new HttpError(404, `${label}不存在`);
    return id;
  }

  const router = Router();

  // GET /：浅列表 [{id,name,createdAt}]（列表场景不回传大字段，降低传输量）。
  // createdAt 缺失的旧资产回退文件修改时间（不回写，写入路径会逐步补齐）。
  // 单个文件损坏只跳过并告警——一个坏文件不让整页列表 500。
  router.get('/', async (_req, res, next) => {
    try {
      const dir = dirOf();
      const files = (await listDir(dir)).filter((name) => name.endsWith('.json'));
      const assets = await Promise.all(
        files.map(async (name) => {
          const file = join(dir, name);
          const asset = await readJson<Asset>(file).catch((err: unknown) => {
            logger.warn({ err, file }, `${label}列表跳过损坏文件`);
            return null;
          });
          if (!asset) return null;
          let createdAt = asset.createdAt;
          if (typeof createdAt !== 'number') {
            try {
              createdAt = (await stat(file)).mtimeMs;
            } catch {
              createdAt = 0;
            }
          }
          return { id: asset.id, name: asset.name, createdAt, ...opts.extraListFields?.(asset) };
        }),
      );
      res.json(assets.filter((it) => it !== null));
    } catch (err) {
      next(err);
    }
  });

  // GET /:id：全量
  router.get('/:id', async (req, res, next) => {
    try {
      const id = assertId(req.params.id);
      const asset = await readJson<Asset>(fileOf(id));
      if (!asset) {
        res.status(404).json({ error: `${label}不存在` });
        return;
      }
      res.json(asset);
    } catch (err) {
      next(err);
    }
  });

  // POST /：校验（无 id）→ [按 name 幂等：同名回既有资产 200] → 服务端生成 uuid + 入库时间 → 原子写 → 201 回全量
  router.post('/', zodBody(createSchema), async (req, res, next) => {
    try {
      if (opts.idempotentByName) {
        const name = String((req.body as { name?: unknown }).name ?? '').trim();
        if (name) {
          const dir = dirOf();
          const files = (await listDir(dir)).filter((f) => f.endsWith('.json'));
          for (const f of files) {
            // 锁外快读只用来找候选；真正的判定与写入在该资产的锁内重读后进行
            const candidate = await readJson<Asset>(join(dir, f)).catch(() => null);
            if (!candidate || candidate.name !== name) continue;
            const hit = await withWorkLock(lockOf(dir, candidate.id), async (): Promise<NameHit<Asset> | null> => {
              const found = await readJson<Asset>(join(dir, f));
              if (!found || found.name !== name) return null; // 锁外看到后已被改名/删除：当没命中
              // 空卡自愈：既有卡 description 为空而新卡有内容 → 升级覆盖（保留 id/createdAt/origin/bio）
              if (opts.upgradeEmptyByName) {
                const existing = found as Asset & { card?: { data?: { description?: string } } };
                const incomingCard = (req.body as { card?: { data?: { description?: string } } }).card;
                const oldDesc = String(existing.card?.data?.description ?? '').trim();
                const newDesc = String(incomingCard?.data?.description ?? '').trim();
                if (!oldDesc && newDesc) {
                  const upgraded = { ...found, name, card: incomingCard, updatedAt: Date.now() } as unknown as Asset;
                  await writeJsonAtomic(join(dir, f), upgraded);
                  return { upgraded: true, asset: upgraded };
                }
              }
              return { upgraded: false, asset: found }; // 幂等命中：返回既有资产，不新建
            });
            if (hit) {
              res.status(200).json(hit.asset);
              return;
            }
          }
        }
      }
      // body 已过 zod 校验；id/createdAt 为服务端元数据（schema 层 createdAt 可选，故断言安全）
      const asset = { ...(req.body as object), id: randomUUID(), createdAt: Date.now() } as unknown as Asset;
      await writeJsonAtomic(fileOf(asset.id), asset);
      res.status(201).json(asset);
    } catch (err) {
      next(err);
    }
  });

  // PATCH /:id：锁内重读 → 顶层浅合并 + 全量重校验（拒绝改 id；不存在的资源 404）
  router.patch('/:id', zodBody(patchSchema), async (req, res, next) => {
    try {
      const id = assertId(req.params.id);
      const dir = dirOf();
      const outcome = await withWorkLock(lockOf(dir, id), async (): Promise<
        { ok: true; asset: Asset } | { ok: false; error?: HttpError }
      > => {
        const existing = await readJson<Asset>(fileOf(id));
        if (!existing) return { ok: false };
        const merged = { ...existing, ...(req.body as Partial<Asset>) };
        const parsed = objectSchema.safeParse(merged);
        if (!parsed.success) {
          return { ok: false, error: new HttpError(400, `更新后的${label}不合法：${formatZodError(parsed.error)}`) };
        }
        await writeJsonAtomic(fileOf(id), parsed.data as Asset);
        return { ok: true, asset: parsed.data as Asset };
      });
      if (!outcome.ok) {
        if (outcome.error) next(outcome.error);
        else res.status(404).json({ error: `${label}不存在` });
        return;
      }
      res.json(outcome.asset);
    } catch (err) {
      next(err);
    }
  });

  // DELETE /:id：幂等删除（不存在也返回 204）。锁内：核对引用 → 级联清理附属文件 → 删 JSON
  router.delete('/:id', async (req, res, next) => {
    try {
      const id = assertId(req.params.id);
      const dir = dirOf();
      const folder = basename(dir) as Folder;
      await withWorkLock(lockOf(dir, id), async () => {
        if (await readJson<Asset>(fileOf(id))) {
          const referencing = await referencingWorks(dirname(dir), folder, id).catch((err: unknown) => {
            if (err instanceof CorruptWorkError) {
              // 不静默跳过：跳过会误删仍被这本书引用的资产
              throw new HttpError(409, `作品「${err.workId}」的数据文件损坏，无法确认是否引用了该${label}；为避免误删仍被使用的${label}，本次未删除，请先修复或删除该作品`);
            }
            throw err;
          });
          if (referencing.length > 0) {
            throw new HttpError(409, '仍有作品引用该' + label + '，请先解除绑定再删除');
          }
        }
        await removeCompanions(companionPaths(libraryDir('.'), dir, id));
        await deleteFile(fileOf(id));
      });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
