// M10 存储路径守门（设计 §12 / D39）：数据根解析（$DSH_HOME → ~/.dsh）、TEAMAGENTS_HOME
// 最优先、旧库 VACUUM INTO 复制迁移（旧文件保留）与失败回退旧路径、展示路径的 `~` 缩写。
// 纪律：每个用例一个唯一临时根，TEAMAGENTS_LEGACY_HOME 恒指向临时目录——本文件绝不写
// 真实 ~/.dsh 或 ~/.teamagents；用例结束关连接（Windows 文件锁）→ 还原环境变量 → 删临时目录。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MIGRATIONS, createRole, listRoles, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import {
  NodeSqliteDb,
  closeDatabase,
  databasePath,
  displayPath,
  dshHome,
  lastMigration,
  legacyDatabasePath,
  openDatabase,
  teamagentsHome,
} from '../../plugins/teamagents/src/sqlite.js';

type EnvSnapshot = Record<'TEAMAGENTS_HOME' | 'DSH_HOME' | 'TEAMAGENTS_LEGACY_HOME', string | undefined>;

const ENV_KEYS = ['TEAMAGENTS_HOME', 'DSH_HOME', 'TEAMAGENTS_LEGACY_HOME'] as const;

/** 确定性 id/时钟（db.ts 是纯逻辑，测试自己注入） */
let counter = 0;
const idGen: IdGen = {
  roleId: () => `role-path-${++counter}`,
  teamId: () => `team-path-${++counter}`,
  now: () => '2026-12-02T00:00:00.000Z',
};

let root: string;
let previousEnv: EnvSnapshot;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-paths-'));
  previousEnv = {
    TEAMAGENTS_HOME: process.env.TEAMAGENTS_HOME,
    DSH_HOME: process.env.DSH_HOME,
    TEAMAGENTS_LEGACY_HOME: process.env.TEAMAGENTS_LEGACY_HOME,
  };
  // 默认：无重定向 home、旧目录指向一个空临时目录（任何用例都不可能读到真实 ~/.teamagents）
  delete process.env.TEAMAGENTS_HOME;
  delete process.env.DSH_HOME;
  process.env.TEAMAGENTS_LEGACY_HOME = path.join(root, 'legacy-default');
});

afterEach(() => {
  // 先关连接再删临时目录（Windows 下打开的库文件会锁住删除）
  closeDatabase();
  for (const key of ENV_KEYS) {
    const value = previousEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(root, { recursive: true, force: true });
});

/** 造一个旧库（正常 schema + 指定角色名），模拟 M10 之前的库；WAL 模式与线上一致 */
function seedLegacyDb(file: string, roleNames: string[]): void {
  openSeededLegacyDb(file, roleNames).close();
}

/**
 * 打开并 seed 旧库，返回**仍打开**的连接（调用方负责 close）。
 * 不关连接 = WAL 里已提交的数据保持未 checkpoint（模拟线上仍在写的旧库）。
 */
function openSeededLegacyDb(file: string, roleNames: string[]): NodeSqliteDb {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new NodeSqliteDb(file);
  try {
    migrateSchema(db);
    db.exec('PRAGMA journal_mode = WAL');
    for (const name of roleNames) createRole(db, { name }, idGen);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

describe('数据根与数据目录解析', () => {
  it('TEAMAGENTS_HOME 最优先（同时设 DSH_HOME 也不影响）', () => {
    const explicitHome = path.join(root, 'explicit-home');
    process.env.TEAMAGENTS_HOME = explicitHome;
    process.env.DSH_HOME = path.join(root, 'unused-dsh');
    expect(teamagentsHome()).toBe(explicitHome);
    expect(databasePath()).toBe(path.join(explicitHome, 'teamagents.db'));
  });

  it('无 TEAMAGENTS_HOME 时 $DSH_HOME 生效：去空白后作为数据根，数据目录 <根>/teamagents', () => {
    const dsh = path.join(root, 'dsh');
    process.env.DSH_HOME = `  ${dsh}  `;
    expect(dshHome()).toBe(dsh);
    expect(teamagentsHome()).toBe(path.join(dsh, 'teamagents'));
    expect(databasePath()).toBe(path.join(dsh, 'teamagents', 'teamagents.db'));
  });

  it('空白 DSH_HOME 视同未设置 → homedir()/.dsh（不打开库，不写真实 home）', () => {
    process.env.DSH_HOME = '   ';
    const fallback = path.join(os.homedir(), '.dsh');
    expect(dshHome()).toBe(fallback);
    expect(teamagentsHome()).toBe(path.join(fallback, 'teamagents'));
    expect(databasePath()).toBe(path.join(fallback, 'teamagents', 'teamagents.db'));
  });

  it('旧库位置：TEAMAGENTS_LEGACY_HOME 覆盖（去空白）；缺省 homedir()/.teamagents/teamagents.db', () => {
    process.env.TEAMAGENTS_LEGACY_HOME = `  ${path.join(root, 'legacy')}  `;
    expect(legacyDatabasePath()).toBe(path.join(root, 'legacy', 'teamagents.db'));
    delete process.env.TEAMAGENTS_LEGACY_HOME;
    expect(legacyDatabasePath()).toBe(path.join(os.homedir(), '.teamagents', 'teamagents.db'));
  });

  it('TEAMAGENTS_HOME 去空白后使用；全空白视同未设置（回落 DSH 数据根且仍允许迁移）', () => {
    const explicitHome = path.join(root, 'spaced-home');
    process.env.TEAMAGENTS_HOME = `  ${explicitHome}  `;
    expect(teamagentsHome()).toBe(explicitHome);

    // 空白 = 未设置：目录回落 <DSH_HOME>/teamagents，迁移门禁也放行（有旧库就复制）
    process.env.TEAMAGENTS_HOME = '   ';
    process.env.DSH_HOME = path.join(root, 'dsh');
    seedLegacyDb(legacyDatabasePath(), ['BlankHomeRole']);
    expect(teamagentsHome()).toBe(path.join(root, 'dsh', 'teamagents'));
    const db = openDatabase();
    expect(databasePath()).toBe(path.join(root, 'dsh', 'teamagents', 'teamagents.db'));
    expect(listRoles(db).map((role) => role.name)).toEqual(['BlankHomeRole']);
    expect(lastMigration()?.ok).toBe(true);
  });
});

describe('旧库自动迁移（VACUUM INTO）', () => {
  it('新库缺失 + 旧库存在 → 复制到 <DSH_HOME>/teamagents，数据可用、旧文件保留', () => {
    const dsh = path.join(root, 'dsh');
    process.env.DSH_HOME = dsh;
    const target = path.join(dsh, 'teamagents', 'teamagents.db');
    const legacyFile = legacyDatabasePath();
    seedLegacyDb(legacyFile, ['MigratedRole']);

    const db = openDatabase();
    expect(databasePath()).toBe(target);
    expect(fs.existsSync(target)).toBe(true);
    expect(fs.existsSync(`${target}.migrating`)).toBe(false); // 原子发布：不留临时文件
    expect(fs.existsSync(legacyFile)).toBe(true); // 旧文件保留作备份，不删
    expect(listRoles(db).map((role) => role.name)).toEqual(['MigratedRole']);
    expect(db.userVersion()).toBe(MIGRATIONS.length); // user_version 随 VACUUM INTO 一起复制
    expect(lastMigration()).toEqual({ from: legacyFile, to: target, ok: true });
    expect(lastMigration()?.ok).toBe(true);

    // 关掉重开：新库已在，不再复制，数据仍在
    closeDatabase();
    const reopened = openDatabase();
    expect(listRoles(reopened).map((role) => role.name)).toEqual(['MigratedRole']);
    expect(fs.existsSync(legacyFile)).toBe(true);
  });

  it('设置 TEAMAGENTS_HOME 时不做迁移（测试/开发重定向绝不碰旧库）', () => {
    const explicitHome = path.join(root, 'explicit-home');
    process.env.TEAMAGENTS_HOME = explicitHome;
    const legacyFile = legacyDatabasePath();
    seedLegacyDb(legacyFile, ['OldOnlyRole']);

    const db = openDatabase();
    expect(databasePath()).toBe(path.join(explicitHome, 'teamagents.db'));
    expect(listRoles(db)).toEqual([]); // 新库是空库，不是旧库副本
    expect(lastMigration()).toBeNull();
    // 旧库没被动过
    const legacy = new NodeSqliteDb(legacyFile);
    try {
      expect(listRoles(legacy).map((role) => role.name)).toEqual(['OldOnlyRole']);
    } finally {
      legacy.close();
    }
  });

  it('新库已存在时不迁移（不覆盖新数据）', () => {
    const dsh = path.join(root, 'dsh');
    process.env.DSH_HOME = dsh;
    const target = path.join(dsh, 'teamagents', 'teamagents.db');
    seedLegacyDb(legacyDatabasePath(), ['LegacyRole']);
    seedLegacyDb(target, ['NewRole']);

    const db = openDatabase();
    expect(listRoles(db).map((role) => role.name)).toEqual(['NewRole']);
    expect(lastMigration()).toBeNull();
  });

  it('迁移失败（目标父级是文件）→ 回退旧路径继续可用，诊断进 lastMigration()', () => {
    const blocked = path.join(root, 'blocked');
    fs.writeFileSync(blocked, 'not a directory'); // <blocked>/teamagents 建不出来
    process.env.DSH_HOME = blocked;
    const legacyFile = legacyDatabasePath();
    seedLegacyDb(legacyFile, ['FallbackRole']);

    const db = openDatabase();
    expect(databasePath()).toBe(legacyFile); // 回退旧库，不丢数据
    expect(listRoles(db).map((role) => role.name)).toEqual(['FallbackRole']);

    const migration = lastMigration();
    expect(migration).not.toBeNull();
    expect(migration?.ok).toBe(false);
    expect(migration?.from).toBe(legacyFile);
    expect(migration?.to).toBeNull();
    expect(typeof migration?.reason).toBe('string');
    expect(migration?.reason?.length ?? 0).toBeGreaterThan(0);
    expect(fs.existsSync(legacyFile)).toBe(true);
  });

  it('迁移失败后每次重新打开仍可回退工作（连接丢弃不影响旧库）', () => {
    const blocked = path.join(root, 'blocked');
    fs.writeFileSync(blocked, 'not a directory');
    process.env.DSH_HOME = blocked;
    const legacyFile = legacyDatabasePath();
    seedLegacyDb(legacyFile, ['RetryRole']);

    expect(listRoles(openDatabase()).map((role) => role.name)).toEqual(['RetryRole']);
    closeDatabase();
    expect(listRoles(openDatabase()).map((role) => role.name)).toEqual(['RetryRole']);
  });

  it('旧库是 WAL 且还有未 checkpoint 的已提交数据 → 复制后新库数据完整', () => {
    const dsh = path.join(root, 'dsh');
    process.env.DSH_HOME = dsh;
    const legacyFile = legacyDatabasePath();
    // 保持连接不关：第二次写入留在 WAL，尚未 checkpoint（模拟线上仍在写的旧库）
    const holder = openSeededLegacyDb(legacyFile, ['BeforeCheckpointRole']);
    try {
      createRole(holder, { name: 'InWalRole' }, idGen);
      expect(fs.existsSync(`${legacyFile}-wal`)).toBe(true);

      const db = openDatabase();
      expect(listRoles(db).map((role) => role.name).sort()).toEqual(['BeforeCheckpointRole', 'InWalRole']);
      expect(lastMigration()?.ok).toBe(true);
    } finally {
      holder.close();
    }
  });

  it('路径含单引号也能迁移（VACUUM INTO 目标按 SQL 字面量转义）', () => {
    const dsh = path.join(root, "dsh'root");
    process.env.DSH_HOME = dsh;
    process.env.TEAMAGENTS_LEGACY_HOME = path.join(root, "legacy'home");
    const legacyFile = legacyDatabasePath();
    seedLegacyDb(legacyFile, ['QuoteRole']);

    const db = openDatabase();
    const target = path.join(dsh, 'teamagents', 'teamagents.db');
    expect(databasePath()).toBe(target);
    expect(listRoles(db).map((role) => role.name)).toEqual(['QuoteRole']);
    expect(lastMigration()).toEqual({ from: legacyFile, to: target, ok: true });
  });

  it('上次中断残留的 .migrating 临时文件会被清掉，不阻塞迁移', () => {
    const dsh = path.join(root, 'dsh');
    process.env.DSH_HOME = dsh;
    const target = path.join(dsh, 'teamagents', 'teamagents.db');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(`${target}.migrating`, 'garbage from an interrupted VACUUM INTO');
    seedLegacyDb(legacyDatabasePath(), ['CleanRole']);

    const db = openDatabase();
    expect(databasePath()).toBe(target);
    expect(listRoles(db).map((role) => role.name)).toEqual(['CleanRole']);
    expect(fs.existsSync(`${target}.migrating`)).toBe(false); // 残留被清理
    expect(lastMigration()?.ok).toBe(true);
  });

  it('正式目标打不开（NOTADB）且有旧库 → 坏文件改名留存后重新迁移', () => {
    const dsh = path.join(root, 'dsh');
    process.env.DSH_HOME = dsh;
    const target = path.join(dsh, 'teamagents', 'teamagents.db');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'not a sqlite database file (residue from an interrupted run)');
    seedLegacyDb(legacyDatabasePath(), ['RecoveredRole']);

    const db = openDatabase();
    expect(databasePath()).toBe(target);
    expect(listRoles(db).map((role) => role.name)).toEqual(['RecoveredRole']);
    expect(lastMigration()?.ok).toBe(true);
    // 坏文件没被删：改名留存（teamagents.db.corrupt-<ts>），内容原样
    const quarantined = fs.readdirSync(path.dirname(target)).filter((name) => name.startsWith('teamagents.db.corrupt-'));
    expect(quarantined).toHaveLength(1);
    expect(fs.readFileSync(path.join(path.dirname(target), quarantined[0]!), 'utf8')).toContain('not a sqlite database');
  });

  it('正式目标打不开且没有旧库 → 不擅自改名，按打开失败上报', () => {
    const dsh = path.join(root, 'dsh');
    process.env.DSH_HOME = dsh;
    const target = path.join(dsh, 'teamagents', 'teamagents.db');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'not a sqlite database file at all');

    expect(() => openDatabase()).toThrow();
    expect(fs.existsSync(target)).toBe(true); // 没有旧库可回退：文件保留原样
    expect(fs.readdirSync(path.dirname(target)).filter((name) => name.includes('.corrupt-'))).toEqual([]);
    expect(lastMigration()).toBeNull();
  });

  it('设置 TEAMAGENTS_HOME 时正式目标损坏也不擅自改名（重定向目录归调用方管）', () => {
    const explicitHome = path.join(root, 'explicit-home');
    process.env.TEAMAGENTS_HOME = explicitHome;
    seedLegacyDb(legacyDatabasePath(), ['LegacyRole']);
    const target = path.join(explicitHome, 'teamagents.db');
    fs.mkdirSync(explicitHome, { recursive: true });
    fs.writeFileSync(target, 'not a sqlite database file at all');

    expect(() => openDatabase()).toThrow();
    expect(fs.existsSync(target)).toBe(true);
    expect(fs.readdirSync(explicitHome).filter((name) => name.includes('.corrupt-'))).toEqual([]);
  });
});

describe('展示路径（state.db.home 口径）', () => {
  it('家目录下用 `~/...` 缩写且分隔符统一为 `/`', () => {
    expect(displayPath(path.join(os.homedir(), '.dsh', 'teamagents'))).toBe('~/.dsh/teamagents');
    expect(displayPath(os.homedir())).toBe('~');
  });

  it('家目录外原样返回绝对路径', () => {
    const outside = path.join(path.parse(os.homedir()).root, 'teamagents-outside-home');
    const shown = displayPath(outside);
    expect(shown.startsWith('~')).toBe(false);
    expect(path.isAbsolute(shown)).toBe(true);
    expect(path.resolve(shown)).toBe(path.resolve(outside));
  });
});
