// node:sqlite 适配（Host 专用：Client 半与纯逻辑不得 import 本文件）。
// - NodeSqliteDb 把 node:sqlite 摆成 db.ts 要的 SqlWriter 形状（事务用 BEGIN/SAVEPOINT
//   补齐，SAVEPOINT 名带 ta_sp_ 前缀，嵌套退化）。
// - 数据目录 ~/.teamagents/、单条连接（WAL 下避免多句柄竞争写锁）、懒打开 + 打开
//   失败诊断；测试用 TEAMAGENTS_HOME 重定向，绝不污染真实 home。
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SchemaTooNewError, migrateSchema, type SqlStatement, type SqlWriter } from './db.js';

/** 数据目录（测试用 TEAMAGENTS_HOME 重定向；设计 §12） */
export function teamagentsHome(): string {
  return process.env.TEAMAGENTS_HOME ?? join(homedir(), '.teamagents');
}

/** 数据库文件路径 */
export function databasePath(): string {
  return join(teamagentsHome(), 'teamagents.db');
}

export class NodeSqliteDb implements SqlWriter {
  readonly raw: DatabaseSync;

  private depth = 0;

  constructor(file: string) {
    this.raw = new DatabaseSync(file);
  }

  prepare(sql: string): SqlStatement {
    return this.raw.prepare(sql) as SqlStatement;
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  userVersion(): number {
    const row = this.raw.prepare('PRAGMA user_version').get() as { user_version?: number | bigint } | undefined;
    return Number(row?.user_version ?? 0);
  }

  setUserVersion(version: number): void {
    this.raw.exec(`PRAGMA user_version = ${version}`);
  }

  /** transaction 语义：返回可调用函数，嵌套时退化为 SAVEPOINT（ta_sp_ 前缀） */
  transaction<T>(fn: () => T): () => T {
    return () => {
      const depth = this.depth + 1;
      const savepoint = `ta_sp_${depth}`;
      this.raw.exec(depth === 1 ? 'BEGIN' : `SAVEPOINT ${savepoint}`);
      this.depth = depth;
      try {
        const value = fn();
        this.raw.exec(depth === 1 ? 'COMMIT' : `RELEASE ${savepoint}`);
        return value;
      } catch (error) {
        try {
          if (depth === 1) {
            this.raw.exec('ROLLBACK');
          } else {
            this.raw.exec(`ROLLBACK TO ${savepoint}`);
            this.raw.exec(`RELEASE ${savepoint}`);
          }
        } catch {
          // 回滚失败时保留原始错误，不掩盖
        }
        throw error;
      } finally {
        this.depth = depth - 1;
      }
    };
  }

  close(): void {
    this.raw.close();
  }
}

interface OpenedDatabase {
  path: string;
  db: NodeSqliteDb;
}

let opened: OpenedDatabase | null = null;

/**
 * 懒打开数据库（唯一连接）：库不存在时自动建目录建表。HTTP 路由与 Agent 工具
 * 共用这一条连接；路径变化（测试切 TEAMAGENTS_HOME）时先关旧连接再开新的。
 * 打开/迁移失败：关掉半开连接后抛出，诊断文案用 describeOpenError。
 */
export function openDatabase(): NodeSqliteDb {
  const file = databasePath();
  if (opened !== null && opened.path === file) return opened.db;
  closeDatabase();
  mkdirSync(dirname(file), { recursive: true });
  const db = new NodeSqliteDb(file);
  try {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    migrateSchema(db);
  } catch (error) {
    try {
      db.close();
    } catch {
      // 关闭失败不掩盖原始错误
    }
    throw error;
  }
  opened = { path: file, db };
  return db;
}

/** 关闭连接（插件卸载 / 库故障后自愈重开）；失败不阻塞 */
export function closeDatabase(): void {
  if (opened === null) return;
  try {
    opened.db.close();
  } catch {
    // 关闭失败不阻塞卸载
  }
  opened = null;
}

/** 打开/迁移失败的诊断文案（state 路由的 reason 与 503 的 state 段共用） */
export function describeOpenError(error: unknown): string {
  const file = databasePath();
  if (error instanceof SchemaTooNewError) return error.message;
  const code = (error as { code?: string } | null)?.code;
  if (code === 'SQLITE_CANTOPEN' || code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return `无法打开数据库 ${file}（${code}）：检查 ${teamagentsHome()} 目录权限后重试。`;
  }
  return `打开数据库 ${file} 失败：${errorText(error)}`;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
