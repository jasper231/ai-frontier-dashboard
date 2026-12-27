import type { NewsBatch } from './types';
export function chooseSnapshot(generated: unknown, local: unknown, status?: unknown): {batch:NewsBatch;mode:string;reason?:string};
