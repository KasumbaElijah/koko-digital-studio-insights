import { NextResponse } from 'next/server';
import { prisma, serializeData } from '@/lib/prisma';
import { createEmptyReport } from '@/lib/mockData';
import {
  getServerReport,
  getAllServerReports,
  saveServerReport,
} from '@/lib/serverStore';
import { getAuthenticatedUser, canUserAccessClientAsync } from '@/lib/teamAuth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    let clientId = '';
    let startDateParam = '';
    let endDateParam = '';
    let summaryMode = '';
    try {
      const { searchParams } = new URL(request.url);
      clientId = searchParams.get('clientId') || '';
      startDateParam = searchParams.get('startDate') || '';
      endDateParam = searchParams.get('endDate') || '';
      summaryMode = searchParams.get('summary') || '';
    } catch (e) {
      console.warn('URL parse warning on static export:', e);
    }

    // Management Approval Queue summary across all clients
    if (summaryMode === 'all') {
      if (user.role !== 'ADMIN') {
        return NextResponse.json({ error: 'Management access required' }, { status: 403 });
      }
      try {
        const dbReports = await prisma.monthlyReport.findMany({
          include: { client: true },
          orderBy: { createdAt: 'desc' },
        });
        if (dbReports.length > 0) {
          return NextResponse.json({
            success: true,
            reports: serializeData(dbReports),
          });
        }
      } catch {}

      return NextResponse.json({
        success: true,
        reports: getAllServerReports(),
      });
    }

    if (clientId) {
      if (user.role !== 'ADMIN') {
        const hasAccess = await canUserAccessClientAsync(user, clientId);
        if (!hasAccess) {
          return NextResponse.json(
            { error: 'You are not assigned to this client account.' },
            { status: 403 }
          );
        }
      }

      // 1. Check PostgreSQL database first
      try {
        const reports = await prisma.monthlyReport.findMany({
          where: { clientId },
          include: {
            client: true,
            posts: true,
          },
          orderBy: { startDate: 'desc' },
        });

        if (reports.length > 0) {
          const serialized: any[] = serializeData(reports);
          if (serialized[0]) {
            saveServerReport(clientId, serialized[0]);
          }
          return NextResponse.json(serialized);
        }
      } catch (dbErr) {
        console.warn('Prisma DB query reports notice, checking serverStore:', dbErr);
      }

      // 2. Check backend serverStore
      const savedServerReport = getServerReport(clientId);
      if (savedServerReport) {
        return NextResponse.json([savedServerReport]);
      }
    }

    const fallbackReport = {
      ...createEmptyReport(clientId),
      ...(startDateParam ? { startDate: startDateParam } : {}),
      ...(endDateParam ? { endDate: endDateParam } : {}),
    };
    return NextResponse.json([fallbackReport]);
  } catch (error) {
    console.error('Error fetching reports:', error);
    return NextResponse.json([createEmptyReport('')]);
  }
}
