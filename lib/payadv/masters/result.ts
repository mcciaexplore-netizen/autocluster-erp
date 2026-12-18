/**
 * What every master-data server action answers. `inProgressCount` is set when the action refused
 * to switch something off because open requests depend on it: the screen shows the message, asks
 * "Deactivate anyway?" and, on yes, calls the action again with `force` (the original's 409 flow).
 */
export type MasterResult<T> = { ok: true; data: T } | { ok: false; message: string; inProgressCount?: number };
