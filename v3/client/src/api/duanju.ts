/**
 * 短剧项目 API（实施计划 T1.5/T2.7）：project 读写 + 生图
 *
 * project.json 与 work.json 独立 revision（同一把 per-work 写锁，server 侧保证）。
 * PATCH 返回更新后的全量 project（revision+1），调用方以此刷新本地状态。
 *
 * 实现按资源拆在 ./duanju-api/ 下（project 读写 / images 生图 / upload 产物上传回流 / qc 质检），
 * 本文件只做 re-export，导出面不变。
 */
export { getDuanjuProject, patchDuanjuProject, patchDuanju } from './duanju-api/project';
export { imageProviderForApi, generateDuanjuImage, type GenerateImageInput } from './duanju-api/images';
export { duanjuFileUrl, uploadDuanjuVideo, uploadDuanjuImageFile } from './duanju-api/upload';
export { qcDuanjuFrame, type QcFrameResult } from './duanju-api/qc';
