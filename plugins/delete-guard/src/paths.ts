/** Windows path helpers for the C:-drive directory-deletion policy. */

import path from 'node:path';

const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/;
const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/;
const EXTENDED_UNC_PREFIX = /^\\\\\?\\UNC\\/i;
const EXTENDED_PREFIX = /^\\\\\?\\/;

/** Remove a `\\?\` prefix that may wrap an otherwise normal Windows path. */
function stripExtendedPrefix(value: string): string {
  if (EXTENDED_UNC_PREFIX.test(value)) return `\\\\${value.slice(8)}`;
  if (EXTENDED_PREFIX.test(value)) return value.slice(4);
  return value;
}

/** Drop trailing separators except for a drive root such as `C:\`. */
function trimTrailingSeparators(value: string): string {
  if (/^[A-Za-z]:\\$/.test(value)) return value;
  if (/^\\\\[^\\]+\\[^\\]+\\?$/.test(value)) return value.replace(/\\$/, '');
  return value.replace(/\\+$/, '');
}

/**
 * Normalize a Windows path. Relative paths are resolved only when the session
 * cwd is itself a Windows drive path; non-Windows paths are left unresolved.
 * @param raw - path text after PowerShell variable expansion.
 * @param cwd - current session/command working directory.
 * @returns normalized absolute Windows path, or undefined when not resolvable.
 */
export function normalizeWindowsPath(raw: string, cwd?: string | undefined): string | undefined {
  let value = raw.trim();
  if (value === '') return undefined;
  value = stripExtendedPrefix(value);

  const absolute = WINDOWS_DRIVE_PREFIX.test(value) || value.startsWith('\\\\') || value.startsWith('//');
  if (absolute) {
    const normalized = path.win32.normalize(value);
    // `C:` (no separator) means the process's current directory on that drive;
    // resolving it from the host process would be misleading.
    if (/^[A-Za-z]:$/.test(normalized)) return undefined;
    return trimTrailingSeparators(normalized);
  }

  if (cwd !== undefined && WINDOWS_ABSOLUTE.test(cwd)) {
    return trimTrailingSeparators(path.win32.resolve(cwd, value));
  }
  return undefined;
}

/** Whether a raw operand contains a wildcard. */
export function hasWildcard(value: string): boolean {
  return /[*?]/.test(value);
}

/**
 * The directory a wildcard operand removes. `C:\a\*` and `C:\a\b*` both yield
 * `C:\a`; `C:\a\b\*` yields `C:\a\b`.
 * @param raw - operand text, before cwd resolution.
 * @returns the non-wildcard directory prefix to normalize.
 */
export function wildcardBase(raw: string): string {
  const index = raw.search(/[*?]/);
  if (index === -1) return raw;
  const prefix = raw.slice(0, index);
  if (prefix === '') return '.';
  if (/[\\/]$/.test(prefix)) {
    const trimmed = prefix.replace(/[\\/]+$/, '');
    if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}\\`;
    return trimmed === '' ? '\\' : trimmed;
  }
  const directory = path.win32.dirname(prefix);
  return directory === '' ? '.' : directory;
}

/** Resolve a deletion operand to a normalized directory path. */
export function resolvePathTarget(
  raw: string,
  cwd: string | undefined,
  wildcardAware: boolean,
): { path: string; wildcard: boolean } | undefined {
  const wildcard = wildcardAware && hasWildcard(raw);
  const base = wildcard ? wildcardBase(raw) : raw;
  const resolved = normalizeWindowsPath(base, cwd);
  if (resolved === undefined) return undefined;
  return { path: resolved, wildcard };
}

/** Whether a normalized path is on drive C:. */
export function isDriveCPath(value: string): boolean {
  return /^c:\\/i.test(value);
}

/** Case-insensitive comparison form used for containment checks. */
function comparisonForm(value: string): string {
  const lower = value.toLowerCase().replace(/\//g, '\\');
  if (/^[a-z]:\\$/.test(lower)) return lower;
  return lower.replace(/\\+$/, '');
}

/** Whether `target` is `root` or lies beneath it (Windows semantics). */
export function isUnderOrEqual(target: string, root: string): boolean {
  const t = comparisonForm(target);
  const r = comparisonForm(root);
  if (t === r) return true;
  const prefix = r.endsWith('\\') ? r : `${r}\\`;
  return t.startsWith(prefix);
}

/** Whether a target lies inside any allowed temporary root. */
export function isInTemporaryRoot(target: string, tempRoots: readonly string[]): boolean {
  return tempRoots.some(root => isUnderOrEqual(target, root));
}

/** Stable key for de-duplicating paths inside one scan. */
export function pathKey(value: string): string {
  return comparisonForm(value);
}
