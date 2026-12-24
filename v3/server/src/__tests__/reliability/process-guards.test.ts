// R1：进程级错误兜底——运行期的 unhandledRejection / uncaughtException 记 error 日志，处理器自己不抛错。
// （「不退出」没法有意义地断言：实现里根本不引用 process.exit，对它做 spy 的断言恒为真。）
// 用假 emitter 驱动处理器（不对真 process 发 uncaughtException，否则 vitest 自己的监听器会把用例判挂）。
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

import { installProcessGuards, type GuardTarget } from '../../startup/process-guards';

describe('installProcessGuards', () => {
  it('两个事件都被接住并各记一条 error 日志（带原始错误与来源），处理器不抛错', () => {
    const error = vi.fn();
    const target = new EventEmitter();
    const guards = installProcessGuards({ error }, target as unknown as GuardTarget);
    try {
      const reason = new Error('下游超时');
      const promise = Promise.reject(reason);
      promise.catch(() => undefined);
      expect(() => target.emit('unhandledRejection', reason, promise)).not.toThrow();
      expect(() => target.emit('uncaughtException', new Error('流已销毁'), 'uncaughtException')).not.toThrow();

      expect(error).toHaveBeenCalledTimes(2);
      expect(error.mock.calls[0]![0]).toMatchObject({ err: reason });
      expect(error.mock.calls[1]![0]).toMatchObject({ err: { message: '流已销毁' }, origin: 'uncaughtException' });
      // 事件发完监听器仍在：之后的异常照样有人接
      expect(target.listenerCount('uncaughtException')).toBe(1);
    } finally {
      guards.uninstall();
    }
  });

  it('uninstall 后两个监听器都已移除', () => {
    const target = new EventEmitter();
    const guards = installProcessGuards({ error: vi.fn() }, target as unknown as GuardTarget);
    expect(target.listenerCount('unhandledRejection')).toBe(1);
    expect(target.listenerCount('uncaughtException')).toBe(1);
    guards.uninstall();
    expect(target.listenerCount('unhandledRejection')).toBe(0);
    expect(target.listenerCount('uncaughtException')).toBe(0);
  });
});
