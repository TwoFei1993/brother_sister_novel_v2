import {WRITING_MODEL,REVIEW_MODEL} from '@shared/llm/source';
export const source=process.env.SERIAL_MODEL==='zhipu'?'zhipu':'claude';
export const model=source==='zhipu'?REVIEW_MODEL:WRITING_MODEL;
