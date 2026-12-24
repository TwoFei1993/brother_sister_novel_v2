/**
 * 进程级错误兜底：unhandledRejection / uncaughtException 只记 error 日志，**不退出进程**。
 *
 * 取舍（刻意偏离 Node 官方「uncaughtException 后退出」的建议）：
 * 本服务是 Docker 单实例单进程，同一时刻可能跑着多个分钟级的生成任务（章节生成、成片合成、
 * 配音）。崩溃重启会让全部在途任务中断、用户等了几分钟的产物作废，这个代价高于「异常后
 * 状态可能不一致」的风险——文件写入走 tmp+rename，最坏情况是单个请求失败，不会写坏数据。
 * 代价是必须把错误完整落盘（logger 的 err 序列化），否则事后无从排查。
 * 边界：这里只管「运行期」的异常。启动阶段的失败（如端口被占导致监听失败）必须退出，否则进程活着
 * 却永不监听、容器编排也不会重启它——那一类由 main.ts 监听 server 的 error 事件后显式退出。
 */
import type { Logger } from 'pino';

/** 只依赖 pino logger 的 error 方法，便于单测注入假实现 */
type ErrorLogger = Pick<Logger, 'error'>;

/** 监听目标（默认 process；测试用 EventEmitter 代替并做一次转型，避免惊动 vitest 自己的处理器） */
export type GuardTarget = Pick<NodeJS.Process, 'on' | 'off'>;

export interface ProcessGuards {
  /** 卸载两个监听器（测试与热重载场景用） */
  uninstall: () => void;
}

export function installProcessGuards(log: ErrorLogger, target: GuardTarget = process): ProcessGuards {
  const onRejection = (reason: unknown, promise: Promise<unknown>): void => {
    log.error({ err: reason, promise: String(promise) }, '未处理的 Promise 拒绝（进程继续运行）');
  };
  const onException = (err: Error, origin: string): void => {
    log.error({ err, origin }, '未捕获异常（进程继续运行）');
  };
  target.on('unhandledRejection', onRejection);
  target.on('uncaughtException', onException);
  return {
    uninstall: () => {
      target.off('unhandledRejection', onRejection);
      target.off('uncaughtException', onException);
    },
  };
}
