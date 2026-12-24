/**
 * 产物流式响应（GET /works/:id/duanju/files/:name）的流错误兜底。
 *
 * `createReadStream(file).pipe(res)` 有两个坑：
 * 1. 源流上的 `error` 没人监听（文件在 stat 之后被删、读到一半 I/O 出错）→ 未捕获异常，进程退出；
 * 2. `pipe` 在目标关闭时只解绑、不销毁源流 → 客户端中途断开后文件句柄挂到 GC 才释放。
 * 这里统一处理：
 * - 响应头已实际发出（已写出字节）：只能掐断连接，客户端收到连接重置；
 * - 还没发出：清掉预设的 Content-Length/Content-Range，交给 next 走错误处理器
 *   （文件消失 → 404「文件不存在」，其余原样上抛）；
 * - 响应关闭即销毁源流。
 */
import { createReadStream } from 'node:fs';
import type { NextFunction, Response } from 'express';

import { HttpError } from '../../../middleware/validate';
import { logger } from '../../../middleware/logger';

export interface ByteRange {
  start: number;
  end: number;
}

/** 文件在 stat 之后被删 / 读到一半消失：按「不存在」处理 */
function isMissing(err: Error & { code?: string }): boolean {
  return err.code === 'ENOENT' || err.code === 'ENOTDIR';
}

/** 新建带错误监听的读流；监听必须在 pipe 之前挂好（error 可能在下一轮事件循环就到） */
export function createGuardedStream(file: string, onError: (err: Error) => void, range?: ByteRange) {
  const stream = createReadStream(file, range ? { start: range.start, end: range.end } : undefined);
  stream.on('error', onError);
  return stream;
}

/** 把文件流进响应；可选字节区间（206 分段） */
export function streamFileToResponse(file: string, res: Response, next: NextFunction, range?: ByteRange): void {
  const stream = createGuardedStream(file, (err) => {
    if (res.headersSent) {
      logger.warn({ err, file }, '产物流读取失败，掐断响应');
      res.destroy();
      return;
    }
    res.removeHeader('Content-Length');
    res.removeHeader('Content-Range');
    next(isMissing(err) ? new HttpError(404, '文件不存在') : err);
  }, range);
  res.on('close', () => {
    if (!stream.destroyed) stream.destroy();
  });
  stream.pipe(res);
}
