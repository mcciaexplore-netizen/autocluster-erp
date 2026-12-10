/* eslint-disable @typescript-eslint/no-explicit-any */
/** HR Studio's local SQLite mode uses Node's built-in node:sqlite (Node 22.13+), which ERP1's older @types/node does not describe. */
declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string, options?: unknown);
    exec(sql: string): void;
    prepare(sql: string): any;
    close(): void;
    [key: string]: any;
  }
}
