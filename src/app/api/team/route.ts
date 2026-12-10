import { NextResponse } from 'next/server';
import {
  getAuthenticatedUser,
  getTeamUsersAsync,
  saveTeamUserAsync,
  deleteTeamUserAsync,
  hashPassword,
  TeamRole,
  TeamUserRecord,
} from '@/lib/teamAuth';

export const dynamic = 'force-dynamic';

async function getCallerAdmin() {
  const user = await getAuthenticatedUser();
  if (!user || user.role !== 'ADMIN') return null;
  return user;
}

export async function GET() {
  const admin = await getCallerAdmin();
  if (!admin) {
    return NextResponse.json(
      { success: false, error: 'Management (Admin) access required.' },
      { status: 403 }
    );
  }

  const { users, storage } = await getTeamUsersAsync();
  const safeUsers = users.map(({ passwordHash, ...rest }) => rest);
  return NextResponse.json({ success: true, storage, users: safeUsers });
}

export async function POST(request: Request) {
  const admin = await getCallerAdmin();
  if (!admin) {
    return NextResponse.json(
      { success: false, error: 'Only Management (Admin) can invite or update team members.' },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const { id, name, email, password, role, assignedClientIds } = body;

    if (!name || !email) {
      return NextResponse.json(
        { success: false, error: 'Name and email/username are required.' },
        { status: 400 }
      );
    }

    const { users: existingUsers } = await getTeamUsersAsync();
    const existing = existingUsers.find(
      (u) => u.id === id || u.email.toLowerCase() === String(email).trim().toLowerCase()
    );

    if (!existing && (!password || String(password).trim().length < 6)) {
      return NextResponse.json(
        {
          success: false,
          error: 'A password (minimum 6 characters) is required when creating a new team member.',
        },
        { status: 400 }
      );
    }

    const validRole: TeamRole = role === 'ADMIN' ? 'ADMIN' : 'ACCOUNT_MANAGER';
    const cleanAssigned: string[] =
      validRole === 'ADMIN'
        ? ['*']
        : Array.isArray(assignedClientIds)
        ? assignedClientIds.map((x: any) => String(x).trim()).filter(Boolean)
        : existing?.assignedClientIds || [];

    const now = new Date().toISOString();
    const record: TeamUserRecord = {
      id: existing?.id || id || `user_${Date.now()}`,
      name: String(name).trim(),
      email: String(email).trim().toLowerCase(),
      passwordHash:
        password && String(password).trim()
          ? hashPassword(String(password))
          : existing!.passwordHash,
      role: validRole,
      assignedClientIds: cleanAssigned,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const { user: savedRecord, storage } = await saveTeamUserAsync(record);
    const { users: allUpdated } = await getTeamUsersAsync();
    const { passwordHash: _ph, ...safeUser } = savedRecord;

    return NextResponse.json({
      success: true,
      storage,
      user: safeUser,
      users: allUpdated.map(({ passwordHash, ...rest }) => rest),
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to save team member' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const admin = await getCallerAdmin();
  if (!admin) {
    return NextResponse.json(
      { success: false, error: 'Only Management (Admin) can remove team members.' },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) {
    return NextResponse.json({ success: false, error: 'User ID required' }, { status: 400 });
  }
  if (id === 'user_admin_elijah' || id === admin.id) {
    return NextResponse.json(
      { success: false, error: 'Cannot delete the active primary Management account.' },
      { status: 400 }
    );
  }

  await deleteTeamUserAsync(id);
  const { users: remaining } = await getTeamUsersAsync();

  return NextResponse.json({
    success: true,
    deletedId: id,
    users: remaining.map(({ passwordHash, ...rest }) => rest),
  });
}
