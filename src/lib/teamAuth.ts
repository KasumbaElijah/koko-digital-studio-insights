import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { cookies } from 'next/headers';
import { prisma } from './prisma';
import { DEFAULT_VERIFIED_PAGES } from './managedPages';
import { getServerClients, getServerSocialAccounts } from './serverStore';

export type TeamRole = 'ADMIN' | 'ACCOUNT_MANAGER';

export interface TeamUserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: TeamRole;
  assignedClientIds: string[]; // Client IDs, Page IDs, or '@handles' assigned to this user ('*' for ADMIN)
  resetTokenHash?: string | null;
  resetTokenExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: TeamRole;
  assignedClientIds: string[];
}

export const TEAM_SESSION_COOKIE = 'koko_team_session';

export function cleanEnvValue(val?: string | null): string {
  if (!val) return '';
  return val.trim().replace(/^["']|["']$/g, '').trim();
}

export function getSessionSecret(): string {
  const envSecret = cleanEnvValue(process.env.AUTH_SESSION_SECRET);
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      '[SECURITY WARNING] AUTH_SESSION_SECRET is not set in environment variables. Set a 32+ character AUTH_SESSION_SECRET in Vercel immediately.'
    );
  }
  return 'koko-digital-studio-fallback-signing-key-set-AUTH_SESSION_SECRET';
}

const REPO_DATA_DIR = path.join(process.cwd(), '.data');
const REPO_TEAM_PATH = path.join(REPO_DATA_DIR, 'team_users.json');
const TMP_DATA_DIR = path.join('/tmp', '.koko-data');
const TMP_TEAM_PATH = path.join(TMP_DATA_DIR, 'team_users.json');

/**
 * Hashes a plaintext password using salted scrypt (modern, memory-hard KDF)
 */
export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain.trim(), salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

/**
 * Verifies a password against either modern scrypt:<salt>:<hash> or legacy HMAC-SHA256 hash
 */
export function verifyPassword(plain: string, storedHash: string): boolean {
  const cleanPlain = plain.trim();
  if (!cleanPlain || !storedHash) return false;

  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return false;
    const [, salt, keyHex] = parts;
    try {
      const derived = crypto.scryptSync(cleanPlain, salt, 64);
      const expected = Buffer.from(keyHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  // Backward-compatible legacy HMAC check (upgraded to scrypt automatically on login)
  try {
    const legacyHash = crypto
      .createHmac('sha256', getSessionSecret())
      .update(cleanPlain)
      .digest('hex');
    const a = Buffer.from(legacyHash, 'hex');
    const b = Buffer.from(storedHash, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function getDefaultTeamUsers(): TeamUserRecord[] {
  const now = new Date().toISOString();
  const adminPass = cleanEnvValue(process.env.ADMIN_PASSWORD) || 'KokoAdmin2026!';
  const amPass = cleanEnvValue(process.env.AM_DEFAULT_PASSWORD) || 'KokoTeam2026!';

  return [
    {
      id: 'user_admin_elijah',
      email: 'elijah@kokodigitalstudio.com',
      name: 'Kasumba Zion Elijah (Management)',
      passwordHash: hashPassword(adminPass),
      role: 'ADMIN',
      assignedClientIds: ['*'],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'user_am_sarah',
      email: 'sarah@kokodigitalstudio.com',
      name: 'Sarah Namukasa (Account Manager)',
      passwordHash: hashPassword(amPass),
      role: 'ACCOUNT_MANAGER',
      assignedClientIds: [
        'page_total_tools_ug',
        'page_wadad_spa_ug',
        '@totaltoolsprostoreug',
        '@wadadspaug',
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'user_am_david',
      email: 'david@kokodigitalstudio.com',
      name: 'David Okello (Account Manager)',
      passwordHash: hashPassword(amPass),
      role: 'ACCOUNT_MANAGER',
      assignedClientIds: [
        'page_king_rhymes_music',
        'page_koko_digital_studio',
        '@kingrhymesmusic',
        '@koko_digital_studio',
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
}

let memoryTeamUsers: TeamUserRecord[] | null = null;

function readTeamFileSafe(filePath: string): TeamUserRecord[] | null {
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {}
  return null;
}

function writeTeamUsersFallback(users: TeamUserRecord[]): void {
  memoryTeamUsers = users;
  const serialized = JSON.stringify(users, null, 2);
  try {
    if (!fs.existsSync(REPO_DATA_DIR)) {
      fs.mkdirSync(REPO_DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(REPO_TEAM_PATH, serialized, 'utf-8');
  } catch {}

  try {
    if (!fs.existsSync(TMP_DATA_DIR)) {
      fs.mkdirSync(TMP_DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(TMP_TEAM_PATH, serialized, 'utf-8');
  } catch {}
}

function mapPrismaTeamUser(row: any): TeamUserRecord {
  const assigned = Array.isArray(row.assignedClientIds)
    ? row.assignedClientIds.map((x: any) => String(x))
    : [];
  return {
    id: String(row.id),
    email: String(row.email).toLowerCase(),
    name: String(row.name),
    passwordHash: String(row.passwordHash),
    role: row.role === 'ADMIN' ? 'ADMIN' : 'ACCOUNT_MANAGER',
    assignedClientIds: assigned,
    resetTokenHash: row.resetTokenHash ? String(row.resetTokenHash) : null,
    resetTokenExpiresAt: row.resetTokenExpiresAt
      ? new Date(row.resetTokenExpiresAt).toISOString()
      : null,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : new Date().toISOString(),
  };
}

/**
 * Reads TeamUser records primarily from PostgreSQL (Prisma), auto-seeding defaults if empty,
 * and falls back gracefully to local/tmp file store if DATABASE_URL is not yet reachable.
 */
export async function getTeamUsersAsync(): Promise<{
  users: TeamUserRecord[];
  storage: 'postgres' | 'fallback';
}> {
  try {
    const dbUsers = await prisma.teamUser.findMany({
      orderBy: { createdAt: 'asc' },
    });

    if (dbUsers.length > 0) {
      const mapped = dbUsers.map(mapPrismaTeamUser);
      memoryTeamUsers = mapped;
      return { users: mapped, storage: 'postgres' };
    }

    // PostgreSQL is connected & TeamUser table is empty -> seed defaults permanently into PostgreSQL
    const defaults = getDefaultTeamUsers();
    for (const u of defaults) {
      await prisma.teamUser.upsert({
        where: { email: u.email },
        update: {},
        create: {
          id: u.id,
          email: u.email,
          name: u.name,
          passwordHash: u.passwordHash,
          role: u.role,
          assignedClientIds: u.assignedClientIds,
        },
      });
    }
    const seeded = (await prisma.teamUser.findMany({ orderBy: { createdAt: 'asc' } })).map(
      mapPrismaTeamUser
    );
    memoryTeamUsers = seeded;
    return { users: seeded, storage: 'postgres' };
  } catch {
    // Fallback when DATABASE_URL is not yet configured to a cloud Postgres instance
    const tmpUsers = readTeamFileSafe(TMP_TEAM_PATH);
    const repoUsers = readTeamFileSafe(REPO_TEAM_PATH);
    const users = tmpUsers || repoUsers || memoryTeamUsers || getDefaultTeamUsers();
    if (!tmpUsers && !repoUsers) {
      writeTeamUsersFallback(users);
    }
    memoryTeamUsers = users;
    return { users, storage: 'fallback' };
  }
}

export async function saveTeamUserAsync(user: TeamUserRecord): Promise<{
  user: TeamUserRecord;
  storage: 'postgres' | 'fallback';
}> {
  let storage: 'postgres' | 'fallback' = 'fallback';
  try {
    const saved = await prisma.teamUser.upsert({
      where: { email: user.email.toLowerCase() },
      update: {
        name: user.name,
        passwordHash: user.passwordHash,
        role: user.role,
        assignedClientIds: user.assignedClientIds,
        resetTokenHash: user.resetTokenHash ?? null,
        resetTokenExpiresAt: user.resetTokenExpiresAt
          ? new Date(user.resetTokenExpiresAt)
          : null,
      },
      create: {
        id: user.id,
        email: user.email.toLowerCase(),
        name: user.name,
        passwordHash: user.passwordHash,
        role: user.role,
        assignedClientIds: user.assignedClientIds,
        resetTokenHash: user.resetTokenHash ?? null,
        resetTokenExpiresAt: user.resetTokenExpiresAt
          ? new Date(user.resetTokenExpiresAt)
          : null,
      },
    });
    storage = 'postgres';
    user = mapPrismaTeamUser(saved);
  } catch {
    // Persist to fallback store
  }

  const currentFallback =
    readTeamFileSafe(TMP_TEAM_PATH) ||
    readTeamFileSafe(REPO_TEAM_PATH) ||
    memoryTeamUsers ||
    getDefaultTeamUsers();
  const nextList = [...currentFallback];
  const idx = nextList.findIndex(
    (u) => u.id === user.id || u.email.toLowerCase() === user.email.toLowerCase()
  );
  if (idx >= 0) {
    nextList[idx] = { ...nextList[idx], ...user, updatedAt: new Date().toISOString() };
  } else {
    nextList.push(user);
  }
  writeTeamUsersFallback(nextList);

  return { user, storage };
}

export async function deleteTeamUserAsync(id: string): Promise<void> {
  try {
    await prisma.teamUser.delete({ where: { id } });
  } catch {}

  const currentFallback =
    readTeamFileSafe(TMP_TEAM_PATH) ||
    readTeamFileSafe(REPO_TEAM_PATH) ||
    memoryTeamUsers ||
    [];
  writeTeamUsersFallback(currentFallback.filter((u) => u.id !== id));
}

export function findTeamUserByIdentifier(
  users: TeamUserRecord[],
  identifier: string
): TeamUserRecord | undefined {
  const cleanId = identifier.trim().toLowerCase().replace(/^@/, '');
  const envAdminEmail = cleanEnvValue(process.env.ADMIN_EMAIL).toLowerCase();

  return users.find((u) => {
    const emailLower = u.email.toLowerCase();
    const localPart = emailLower.split('@')[0];
    const nameLower = u.name.toLowerCase();
    const isAdminAlias =
      u.role === 'ADMIN' &&
      (cleanId === 'elijah' ||
        cleanId === 'elijah_kasumba' ||
        cleanId === 'admin' ||
        cleanId === 'elijah@kokodigital.com' ||
        cleanId === 'elijah@kokodigitalstudio.com' ||
        cleanId === 'admin@kokodigital.com' ||
        cleanId === 'admin@kokodigitalstudio.com' ||
        (Boolean(envAdminEmail) && cleanId === envAdminEmail));

    return (
      emailLower === cleanId ||
      localPart === cleanId ||
      nameLower === cleanId ||
      isAdminAlias
    );
  });
}

function timingSafeStringMatch(input: string, expected: string): boolean {
  if (!input || !expected) return false;
  const a = Buffer.from(input.trim(), 'utf-8');
  const b = Buffer.from(expected.trim(), 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function authenticateTeamUser(
  identifier: string,
  password: string
): Promise<SessionUser | null> {
  const { users } = await getTeamUsersAsync();
  const matched = findTeamUserByIdentifier(users, identifier);

  if (!matched) return null;

  // Check stored password hash first
  let isValid = verifyPassword(password, matched.passwordHash);

  // If Management updated ADMIN_PASSWORD in Vercel Environment Variables, allow it for the primary Admin account
  // and immediately sync the new scrypt hash into PostgreSQL so env-based password resets always work.
  const envAdminPass = cleanEnvValue(process.env.ADMIN_PASSWORD);
  if (!isValid && matched.id === 'user_admin_elijah' && envAdminPass) {
    if (timingSafeStringMatch(password, envAdminPass)) {
      isValid = true;
      const syncedAdmin: TeamUserRecord = {
        ...matched,
        passwordHash: hashPassword(envAdminPass),
        updatedAt: new Date().toISOString(),
      };
      await saveTeamUserAsync(syncedAdmin).catch(() => {});
    }
  }

  if (!isValid) return null;

  // Transparently upgrade legacy non-scrypt password hashes on successful login
  if (!matched.passwordHash.startsWith('scrypt:')) {
    const upgraded: TeamUserRecord = {
      ...matched,
      passwordHash: hashPassword(password),
      updatedAt: new Date().toISOString(),
    };
    saveTeamUserAsync(upgraded).catch(() => {});
  }

  return {
    id: matched.id,
    email: matched.email,
    name: matched.name,
    role: matched.role,
    assignedClientIds: matched.assignedClientIds || [],
  };
}

/**
 * Generates a 1-time, 15-minute password reset code (XXXX-XXXX) for a team member.
 * Only Management (Admin) should invoke this via /api/auth/reset-password.
 */
export async function generateTeamResetCode(userId: string): Promise<{
  code: string;
  expiresAt: string;
  email: string;
  name: string;
} | null> {
  const { users } = await getTeamUsersAsync();
  const target = users.find((u) => u.id === userId);
  if (!target) return null;

  const rawHex = crypto.randomBytes(4).toString('hex').toUpperCase();
  const code = `${rawHex.slice(0, 4)}-${rawHex.slice(4, 8)}`;
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  await saveTeamUserAsync({
    ...target,
    resetTokenHash: hashPassword(code.replace(/-/g, '')),
    resetTokenExpiresAt: expiresAt,
    updatedAt: new Date().toISOString(),
  });

  return {
    code,
    expiresAt,
    email: target.email,
    name: target.name,
  };
}

/**
 * Resets a team user's password using either:
 * 1. A valid 1-time 15-minute Reset Code issued by Management, OR
 * 2. A valid server-side Recovery Key (ADMIN_RECOVERY_KEY, CRON_SECRET, or AUTH_SESSION_SECRET from Vercel Env Vars)
 */
export async function resetTeamPassword(
  identifier: string,
  codeOrRecoveryKey: string,
  newPassword: string
): Promise<{ success: boolean; user?: SessionUser; error?: string }> {
  const cleanCode = codeOrRecoveryKey.trim();
  const cleanPass = newPassword.trim();

  if (cleanPass.length < 6) {
    return { success: false, error: 'New password must be at least 6 characters long.' };
  }

  const { users } = await getTeamUsersAsync();
  const target = findTeamUserByIdentifier(users, identifier);
  if (!target) {
    return {
      success: false,
      error: 'No team account found for that email/username.',
    };
  }

  let authorized = false;

  // Path 1: Check unexpired 1-time Reset Code stored on the user record
  if (target.resetTokenHash && target.resetTokenExpiresAt) {
    const expMs = new Date(target.resetTokenExpiresAt).getTime();
    if (!isNaN(expMs) && Date.now() <= expMs) {
      const normalizedCode = cleanCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (verifyPassword(normalizedCode, target.resetTokenHash)) {
        authorized = true;
      }
    }
  }

  // Path 2: Check Vercel Recovery Secret (ADMIN_RECOVERY_KEY, CRON_SECRET, or AUTH_SESSION_SECRET)
  if (!authorized) {
    const recoverySecrets = [
      cleanEnvValue(process.env.ADMIN_RECOVERY_KEY),
      cleanEnvValue(process.env.CRON_SECRET),
      cleanEnvValue(process.env.AUTH_SESSION_SECRET),
    ].filter((s) => s.length >= 12);

    for (const secret of recoverySecrets) {
      if (timingSafeStringMatch(cleanCode, secret)) {
        authorized = true;
        break;
      }
    }
  }

  if (!authorized) {
    return {
      success: false,
      error:
        'Invalid or expired reset code / recovery secret. Ask Management for a fresh 15-minute reset code, or use your Vercel CRON_SECRET / AUTH_SESSION_SECRET.',
    };
  }

  const updatedRecord: TeamUserRecord = {
    ...target,
    passwordHash: hashPassword(cleanPass),
    resetTokenHash: null,
    resetTokenExpiresAt: null,
    updatedAt: new Date().toISOString(),
  };

  await saveTeamUserAsync(updatedRecord);

  return {
    success: true,
    user: {
      id: updatedRecord.id,
      email: updatedRecord.email,
      name: updatedRecord.name,
      role: updatedRecord.role,
      assignedClientIds: updatedRecord.assignedClientIds || [],
    },
  };
}

/**
 * Signs a SessionUser payload into a tamper-proof HMAC-SHA256 token for an HttpOnly cookie
 */
export function createSessionToken(user: SessionUser): string {
  const payload = {
    ...user,
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000, // 30 days
  };
  const dataB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(dataB64)
    .digest('base64url');
  return `${dataB64}.${sig}`;
}

/**
 * Constant-time HMAC-SHA256 signature verification (synchronous payload check)
 */
export function verifySessionTokenSync(token?: string | null): SessionUser | null {
  if (!token || !token.includes('.')) return null;
  try {
    const [dataB64, sig] = token.split('.');
    if (!dataB64 || !sig) return null;
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(dataB64)
      .digest('base64url');

    const sigBuf = Buffer.from(sig, 'utf-8');
    const expBuf = Buffer.from(expectedSig, 'utf-8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(dataB64, 'base64url').toString('utf-8'));
    if (!payload || !payload.id || (payload.exp && Date.now() > payload.exp)) {
      return null;
    }

    return {
      id: payload.id,
      email: payload.email,
      name: payload.name,
      role: payload.role === 'ADMIN' ? 'ADMIN' : 'ACCOUNT_MANAGER',
      assignedClientIds: Array.isArray(payload.assignedClientIds)
        ? payload.assignedClientIds
        : [],
    };
  } catch {
    return null;
  }
}

/**
 * Verifies the session token AND refreshes the user's latest role & assignedClientIds from PostgreSQL
 */
export async function verifySessionToken(token?: string | null): Promise<SessionUser | null> {
  const decoded = verifySessionTokenSync(token);
  if (!decoded) return null;

  try {
    const { users } = await getTeamUsersAsync();
    const latest = users.find((u) => u.id === decoded.id);
    if (!latest) return null;
    return {
      id: latest.id,
      email: latest.email,
      name: latest.name,
      role: latest.role,
      assignedClientIds: latest.assignedClientIds || [],
    };
  } catch {
    return decoded;
  }
}

/**
 * Server-side helper for API route handlers to read & verify the active authenticated user
 */
export async function getAuthenticatedUser(): Promise<SessionUser | null> {
  try {
    const cookieStore = cookies();
    const token = cookieStore.get(TEAM_SESSION_COOKIE)?.value;
    return await verifySessionToken(token);
  } catch {
    return null;
  }
}

export function normalizeScopeToken(val?: string | null): string {
  if (!val) return '';
  return String(val)
    .toLowerCase()
    .replace(/^@/, '')
    .trim();
}

/**
 * Helper to check if a given set of identifiers matches a resolved scope set ('*' for ADMIN)
 */
export function matchesAllowedScope(
  allowed: Set<string> | '*',
  identifiers: Array<string | undefined | null>
): boolean {
  if (allowed === '*') return true;
  if (allowed.size === 0) return false;

  for (const raw of identifiers) {
    const clean = normalizeScopeToken(raw);
    if (!clean) continue;
    if (allowed.has(clean)) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the complete set of normalized client IDs, client names, page IDs, page names,
 * and social handles an authenticated user is authorized to access.
 *
 * - ADMIN (or '*' assignment) => '*' (unrestricted)
 * - ACCOUNT_MANAGER with empty assignedClientIds => empty Set (zero accounts visible)
 * - ACCOUNT_MANAGER with assigned Client Workspaces => automatically includes those clients' connected social handles & pages
 * - ACCOUNT_MANAGER with assigned Pages/Handles => includes those pages/handles and any matching owning client container
 */
export async function getUserAllowedScopeSetAsync(
  user: SessionUser | null
): Promise<Set<string> | '*'> {
  if (!user) return new Set<string>();
  if (user.role === 'ADMIN' || (user.assignedClientIds || []).includes('*')) {
    return '*';
  }

  const allowed = new Set<string>();
  for (const raw of user.assignedClientIds || []) {
    const clean = normalizeScopeToken(raw);
    if (clean) allowed.add(clean);
  }

  if (allowed.size === 0) {
    return allowed;
  }

  // 1. Expand matched verified managed pages (id <-> name <-> ig username/id)
  const addPageAliases = (pageId?: string | null, pageName?: string | null, igUser?: string | null, igId?: string | null) => {
    const tokens = [pageId, pageName, igUser, igId].map(normalizeScopeToken).filter(Boolean);
    if (tokens.some((t) => allowed.has(t))) {
      tokens.forEach((t) => allowed.add(t));
    }
  };

  for (const vp of DEFAULT_VERIFIED_PAGES) {
    addPageAliases(
      vp.id,
      vp.name,
      vp.instagramBusinessAccount?.username,
      vp.instagramBusinessAccount?.id
    );
  }

  // 2. Load real clients & social accounts from PostgreSQL + serverStore fallback to link assigned clients <-> social accounts
  const clientRecords: Array<{
    id: string;
    name: string;
    socialAccounts: Array<{
      platformAccountId?: string | null;
      pageId?: string | null;
      pageName?: string | null;
    }>;
  }> = [];

  try {
    const dbClients = await prisma.client.findMany({
      include: { socialAccounts: true },
    });
    for (const c of dbClients) {
      clientRecords.push({
        id: c.id,
        name: c.name,
        socialAccounts: (c.socialAccounts || []).map((sa) => ({
          platformAccountId: sa.platformAccountId,
          pageId: sa.pageId,
          pageName: sa.pageName,
        })),
      });
    }
  } catch {}

  try {
    const fallbackClients = getServerClients();
    for (const c of fallbackClients) {
      const existing = clientRecords.find((r) => r.id === c.id);
      const fallbackSAs = (c.socialAccounts || []).map((sa) => ({
        platformAccountId: sa.platformAccountId,
        pageId: sa.pageId,
        pageName: sa.pageName,
      }));
      if (existing) {
        existing.socialAccounts.push(...fallbackSAs);
      } else {
        clientRecords.push({
          id: c.id,
          name: c.name,
          socialAccounts: fallbackSAs,
        });
      }
    }
  } catch {}

  try {
    const allServerSAs = getServerSocialAccounts('all');
    for (const sa of allServerSAs) {
      const existing = clientRecords.find((r) => r.id === sa.clientId);
      if (existing) {
        existing.socialAccounts.push({
          platformAccountId: sa.platformAccountId,
          pageId: sa.pageId,
          pageName: sa.pageName,
        });
      } else if (sa.clientId) {
        clientRecords.push({
          id: sa.clientId,
          name: sa.pageName || sa.clientId,
          socialAccounts: [
            {
              platformAccountId: sa.platformAccountId,
              pageId: sa.pageId,
              pageName: sa.pageName,
            },
          ],
        });
      }
    }
  } catch {}

  for (const c of clientRecords) {
    const cIdTok = normalizeScopeToken(c.id);
    const cNameTok = normalizeScopeToken(c.name);
    const clientDirectlyAssigned =
      (Boolean(cIdTok) && allowed.has(cIdTok)) ||
      (Boolean(cNameTok) && allowed.has(cNameTok));

    if (clientDirectlyAssigned) {
      if (cIdTok) allowed.add(cIdTok);
      if (cNameTok) allowed.add(cNameTok);
      // Assigning a client workspace grants access to all social channels connected to that client
      for (const sa of c.socialAccounts) {
        [sa.platformAccountId, sa.pageId, sa.pageName]
          .map(normalizeScopeToken)
          .filter(Boolean)
          .forEach((t) => allowed.add(t));
      }
    } else {
      // If a specific social account/page inside this client was assigned, expand that social account's aliases + owning clientId
      for (const sa of c.socialAccounts) {
        const saTokens = [sa.platformAccountId, sa.pageId, sa.pageName]
          .map(normalizeScopeToken)
          .filter(Boolean);
        if (saTokens.some((t) => allowed.has(t))) {
          saTokens.forEach((t) => allowed.add(t));
          if (cIdTok) allowed.add(cIdTok);
          if (cNameTok) allowed.add(cNameTok);
        }
      }
    }
  }

  // Re-run verified page expansion in case a client's socialAccount resolved to a verified page handle/id
  for (const vp of DEFAULT_VERIFIED_PAGES) {
    addPageAliases(
      vp.id,
      vp.name,
      vp.instagramBusinessAccount?.username,
      vp.instagramBusinessAccount?.id
    );
  }

  return allowed;
}

/**
 * Async RBAC check verifying whether an authenticated user can access a specific clientId / account handles
 */
export async function canUserAccessClientAsync(
  user: SessionUser | null,
  clientId?: string | null,
  extraIdentifiers: Array<string | undefined | null> = []
): Promise<boolean> {
  if (!user) return false;
  if (user.role === 'ADMIN' || (user.assignedClientIds || []).includes('*')) return true;
  const allowed = await getUserAllowedScopeSetAsync(user);
  return matchesAllowedScope(allowed, [clientId, ...extraIdentifiers]);
}

/**
 * Helper to check if a given client or page is accessible to a SessionUser (synchronous direct check)
 */
export function canUserAccessAccount(
  user: SessionUser | null,
  identifiers: Array<string | undefined | null>
): boolean {
  if (!user) return false;
  if (user.role === 'ADMIN' || user.assignedClientIds.includes('*')) return true;

  const normalizedAssigned = new Set(
    (user.assignedClientIds || []).map((x) => normalizeScopeToken(x)).filter(Boolean)
  );

  for (const raw of identifiers) {
    const clean = normalizeScopeToken(raw);
    if (!clean) continue;
    if (normalizedAssigned.has(clean)) {
      return true;
    }
  }
  return false;
}
