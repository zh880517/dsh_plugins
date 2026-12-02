// node:sqlite 适配（Host 专用：Client 半与纯逻辑不得 import 本文件）。
// - NodeSqliteDb 把 node:sqlite 摆成 db.ts 要的 SqlWriter 形状（事务用 BEGIN/SAVEPOINT
//   补齐，SAVEPOINT 名带 ta_sp_ 前缀，嵌套退化）。
// - 数据目录 <DSH_HOME>/teamagents/（设计 §12 / D39：默认 ~/.dsh/teamagents/，与 sessions/、
//   skills/ 等并列），单条连接（WAL 下避免多句柄竞争写锁）、懒打开 + 打开失败诊断；
//   TEAMAGENTS_HOME 重定向（测试/开发），绝不污染真实 home。
// - 旧目录迁移（M10）：新库缺失 + 旧库 ~/.teamagents/teamagents.db 存在 + 未设
//   TEAMAGENTS_HOME 时，用 VACUUM INTO 复制旧库到新路径（先写 <target>.migrating、校验后
//   原子改名，不把半成品留在正式路径；旧文件保留作备份）；复制失败回退旧路径继续可用，
//   诊断记进 lastMigration() / GET /teamagents/state。正式路径上是打不开的损坏文件时，
//   有旧库就改名留存（*.corrupt-<ts>）后重试迁移，没有旧库就按打开失败上报。
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SchemaTooNewError, migrateSchema, type SqlStatement, type SqlWriter } from './db.js';

/** 环境变量路径：未定义或去空白后为空都算没设（与 dsh-home-paths 的 $DSH_HOME 口径一致） */
function envPath(name: string): string | null {
  const raw = process.env[name];
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/** DSH 数据根：$DSH_HOME（去空白非空）→ ~/.dsh（与 dsh-home-paths 的默认规则一致） */
export function dshHome(): string {
  return envPath('DSH_HOME') ?? join(homedir(), '.dsh');
}

/** 本插件数据目录：$TEAMAGENTS_HOME（最优先，测试/开发重定向）→ <dshHome>/teamagents */
export function teamagentsHome(): string {
  return envPath('TEAMAGENTS_HOME') ?? join(dshHome(), 'teamagents');
}

/**
 * 旧位置（M10 之前）的数据库文件路径：$TEAMAGENTS_LEGACY_HOME（仅测试用来重定向旧目录）
 * → ~/.teamagents/teamagents.db。生产环境不设这个变量。
 */
export function legacyDatabasePath(): string {
  const legacyHome = envPath('TEAMAGENTS_LEGACY_HOME') ?? join(homedir(), '.teamagents');
  return join(legacyHome, 'teamagents.db');
}

/** 按当前配置计算出的正式目标库文件路径（不含迁移解析：回退态的实际路径见 databasePath） */
function plannedDatabasePath(): string {
  return join(teamagentsHome(), 'teamagents.db');
}

/**
 * 展示路径：家目录下缩写为 `~/<相对路径>`（分隔符统一成 `/`，即 §12 的 `~/.dsh/teamagents`），
 * 其余返回绝对路径。只做展示，不参与读写路径解析。
 */
export function displayPath(file: string): string {
  const home = resolve(homedir());
  const target = resolve(file);
  const windows = process.platform === 'win32';
  const equals = windows ? target.toLowerCase() === home.toLowerCase() : target === home;
  if (equals) return '~';
  const prefix = home.endsWith(sep) ? home : `${home}${sep}`;
  const under = windows ? target.toLowerCase().startsWith(prefix.toLowerCase()) : target.startsWith(prefix);
  if (!under) return target;
  return `~/${target.slice(prefix.length).split(sep).join('/')}`;
}

/** 启动时旧库复制的诊断（无迁移 → null） */
export interface StorageMigration {
  /** 旧库路径（迁移源） */
  from: string;
  /** 新库路径；复制失败时为 null（已回退旧库） */
  to: string | null;
  /** 复制是否成功 */
  ok: boolean;
  /** 复制失败的原因（ok:false 时给出） */
  reason?: string;
}

/** 一次路径解析的结果：目标路径（含当前 home，用于识别环境变量变化）+ 实际使用的文件 */
interface ResolvedDatabase {
  planned: string;
  actual: string;
}

/** 当前连接解析出的路径（closeDatabase 清空 → 下次打开按当时的 home 重新解析） */
let resolved: ResolvedDatabase | null = null;

/** 迁移诊断：挂在它所属的目标路径上，环境变量（数据根）变了即失效 */
let migration: { planned: string; info: StorageMigration } | null = null;

/**
 * 当前实际使用的数据库文件路径：正常 = <当前数据目录>/teamagents.db；迁移失败回退时
 * 指向旧库。还没打开过（或刚关闭）时返回目标路径，不触发迁移。
 */
export function databasePath(): string {
  const planned = plannedDatabasePath();
  if (resolved !== null && resolved.planned === planned) return resolved.actual;
  return planned;
}

/**
 * 启动时旧库迁移的诊断：没发生迁移 / 数据根（环境变量）已变化 → null。
 * 连接关闭不清诊断：它描述的是本进程这一次启动的迁移结果，直到数据根换了才失效。
 */
export function lastMigration(): StorageMigration | null {
  const planned = plannedDatabasePath();
  if (migration === null || migration.planned !== planned) return null;
  return migration.info;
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
 * 只有默认数据目录才做旧库迁移：TEAMAGENTS_HOME 是测试/开发重定向，设置时绝不碰
 * 真实 ~/.teamagents（否则单测会把开发者自己的旧库复制进临时目录）。
 */
function legacyMigrationAllowed(): boolean {
  return envPath('TEAMAGENTS_HOME') === null;
}

/** SQL 字符串字面量：单引号按 SQLite 规则双写转义 */
function sqlStringLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** 删除文件（best-effort：不存在/占用都不影响主流程） */
function removeQuietly(file: string): void {
  try {
    rmSync(file, { recursive: true, force: true });
  } catch {
    // 删不掉就留给人工清理，不覆盖原始错误
  }
}

/** 迁移临时文件后缀：先写它、校验后再原子改名到正式目标，中断也不会污染正式路径 */
const MIGRATING_SUFFIX = '.migrating';

/**
 * 用 VACUUM INTO 把旧库复制到新路径：源库先 checkpoint（WAL 里的数据也落进去），
 * 复制不删源文件（旧文件保留作备份）。先写 `<target>.migrating` 并校验（能打开、能读
 * sqlite_master）后才 renameSync 发布——中断/失败绝不会在正式路径留下半成品。
 */
function migrateLegacyDb(from: string, to: string): StorageMigration {
  const staging = `${to}${MIGRATING_SUFFIX}`;
  let source: DatabaseSync | null = null;
  let staged: DatabaseSync | null = null;
  try {
    mkdirSync(dirname(to), { recursive: true });
    removeQuietly(staging); // 上次中断留下的临时文件先清掉：VACUUM INTO 要求目标不存在
    source = new DatabaseSync(from);
    source.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    source.exec(`VACUUM INTO ${sqlStringLiteral(staging)}`);
    source.close();
    source = null;
    // 发布前校验：临时文件必须是可读的 SQLite 库（否则宁可回退旧路径也不发布坏库）
    staged = new DatabaseSync(staging);
    staged.prepare('PRAGMA user_version').get();
    staged.prepare('SELECT count(*) AS tables FROM sqlite_master').get();
    staged.close();
    staged = null;
    renameSync(staging, to);
    return { from, to, ok: true };
  } catch (error) {
    try {
      source?.close();
    } catch {
      // 关闭失败不掩盖原始错误
    }
    try {
      staged?.close();
    } catch {
      // 同上
    }
    removeQuietly(staging); // 失败不留半成品
    return { from, to: null, ok: false, reason: errorText(error) };
  }
}

/** 是否为「文件不是数据库 / 库损坏」类错误（SQLITE_NOTADB=26、SQLITE_CORRUPT=11） */
function isCorruptDatabaseError(error: unknown): boolean {
  const candidate = error as { errcode?: unknown; message?: unknown } | null;
  if (candidate?.errcode === 26 || candidate?.errcode === 11) return true;
  const message = candidate?.message;
  return typeof message === 'string' && /not a database|database disk image is malformed/i.test(message);
}

/**
 * 正式目标里是打不开的损坏文件时：有旧库可回退就把坏文件改名留存（`*.corrupt-<ts>`），
 * 让后续重试迁移；TEAMAGENTS_HOME 重定向 / 没有旧库时不擅自处理，按打开失败上报。
 */
function quarantineCorruptTarget(file: string): boolean {
  if (file !== plannedDatabasePath()) return false;
  if (!legacyMigrationAllowed()) return false;
  if (!existsSync(legacyDatabasePath())) return false;
  try {
    renameSync(file, `${file}.corrupt-${Date.now()}`);
    return true;
  } catch {
    return false;
  }
}

/** 解析本次要打开的库路径（必要时先做旧库迁移；失败回退旧路径） */
function resolveDatabase(): ResolvedDatabase {
  const planned = plannedDatabasePath();
  if (resolved !== null && resolved.planned === planned) return resolved;
  // 数据根变了：上一次的迁移诊断不再属于当前路径
  if (migration !== null && migration.planned !== planned) migration = null;
  const legacy = legacyDatabasePath();
  let actual = planned;
  if (legacyMigrationAllowed() && !existsSync(planned) && existsSync(legacy)) {
    const info = migrateLegacyDb(legacy, planned);
    migration = { planned, info };
    // 复制失败：不丢数据，回退旧库继续用（诊断由 lastMigration / state 暴露）
    if (!info.ok) actual = legacy;
  }
  resolved = { planned, actual };
  return resolved;
}

/**
 * 懒打开数据库（唯一连接）：库不存在时自动建目录建表；新库缺失且旧库存在时先复制迁移。
 * HTTP 路由与 Agent 工具共用这一条连接；路径变化（测试切 home 环境变量）时先关旧连接
 * 再开新的。打开/迁移失败：关掉半开连接后抛出，诊断文案用 describeOpenError。
 * 正式目标里若是损坏/半成品文件（NOTADB 类）且有旧库：改名留存后按迁移流程重试一次。
 */
export function openDatabase(): NodeSqliteDb {
  const file = resolveDatabase().actual;
  if (opened !== null && opened.path === file) return opened.db;
  closeOpened();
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
    if (isCorruptDatabaseError(error) && quarantineCorruptTarget(file)) {
      // 坏文件已挪走：丢弃本次路径解析，重开时按正常迁移流程从旧库复制（只自愈一次）
      resolved = null;
      migration = null;
      return openDatabase();
    }
    throw error;
  }
  opened = { path: file, db };
  return db;
}

/** 关闭连接（插件卸载 / 库故障后自愈重开）；失败不阻塞 */
export function closeDatabase(): void {
  closeOpened();
  // 连接关掉后，实际使用路径回落到「按当前 home 计算的目标路径」（下次打开重新解析；
  // 迁移诊断挂在目标路径上，仍可读到，直到数据根变化）
  resolved = null;
}

function closeOpened(): void {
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
    return `无法打开数据库 ${displayPath(file)}（${code}）：检查 ${displayPath(dirname(file))} 目录权限后重试。`;
  }
  return `打开数据库 ${displayPath(file)} 失败：${errorText(error)}`;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
