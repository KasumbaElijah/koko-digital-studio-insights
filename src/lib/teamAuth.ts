import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { cookies } from 'next/headers';
import { prisma } from './prisma';

export type TeamRole = 'ADMIN' | 'ACCOUNT_MANAGER';

export interface TeamUserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: TeamRole;
  assignedClientIds: string[]; // Client IDs, Page IDs, or '@handles' assigned to this user ('*' for ADMIN)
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

export function getSessionSecret(): string {
  const envSecret = process.env.AUTH_SESSION_SECRET?.trim();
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
  const adminPass = process.env.ADMIN_PASSWORD?.trim() || 'KokoAdmin2026!';
  const amPass = process.env.AM_DEFAULT_PASSWORD?.trim() || 'KokoTeam2026!';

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
      },
      create: {
        id: user.id,
        email: user.email.toLowerCase(),
        name: user.name,
        passwordHash: user.passwordHash,
        role: user.role,
        assignedClientIds: user.assignedClientIds,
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

export async function authenticateTeamUser(
  identifier: string,
  password: string
): Promise<SessionUser | null> {
  const cleanId = identifier.trim().toLowerCase().replace(/^@/, '');
  const { users } = await getTeamUsersAsync();

  const matched = users.find((u) => {
    const emailLower = u.email.toLowerCase();
    const localPart = emailLower.split('@')[0];
    const nameLower = u.name.toLowerCase();
    const isAdminAlias =
      u.role === 'ADMIN' &&
      (cleanId === 'elijah' ||
        cleanId === 'elijah_kasumba' ||
        cleanId === 'admin' ||
        cleanId === 'admin@kokodigitalstudio.com');

    return (
      emailLower === cleanId ||
      localPart === cleanId ||
      nameLower === cleanId ||
      isAdminAlias
    );
  });

  if (!matched) return null;

  // Check stored password hash first
  let isValid = verifyPassword(password, matched.passwordHash);

  // If Management updated ADMIN_PASSWORD in Vercel Environment Variables, allow it for the primary Admin account
  // and immediately sync the new scrypt hash into PostgreSQL so env-based password resets always work.
  if (
    !isValid &&
    matched.id === 'user_admin_elijah' &&
    process.env.ADMIN_PASSWORD?.trim()
  ) {
    const envAdminPass = process.env.ADMIN_PASSWORD.trim();
    const a = Buffer.from(password.trim(), 'utf-8');
    const b = Buffer.from(envAdminPass, 'utf-8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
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

/**
 * Helper to check if a given client or page is accessible to a SessionUser
 */
export function canUserAccessAccount(
  user: SessionUser | null,
  identifiers: Array<string | undefined | null>
): boolean {
  if (!user) return false;
  if (user.role === 'ADMIN' || user.assignedClientIds.includes('*')) return true;

  const normalizedAssigned = new Set(
    (user.assignedClientIds || []).map((x) =>
      String(x || '')
        .toLowerCase()
        .replace(/^@/, '')
        .trim()
    )
  );

  for (const raw of identifiers) {
    if (!raw) continue;
    const clean = String(raw).toLowerCase().replace(/^@/, '').trim();
    if (normalizedAssigned.has(clean) || normalizedAssigned.has(`@${clean}`)) {
      return true;
    }
  }
  return false;
}
