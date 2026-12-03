export type PatchOp = { p: (string | number)[]; v?: unknown; d?: 1; a?: unknown[] }
export function equal(a: unknown, b: unknown): boolean
export function diff(a: unknown, b: unknown, path?: (string | number)[], ops?: PatchOp[]): PatchOp[]
export function applyPatch<T>(doc: T, ops: PatchOp[]): T
