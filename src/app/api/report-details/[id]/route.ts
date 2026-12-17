import { NextResponse } from 'next/server';
import { prisma, serializeData } from '@/lib/prisma';
import { createEmptyReport } from '@/lib/mockData';
import {
  getServerReport,
  getServerReportById,
  saveServerReport,
} from '@/lib/serverStore';
import { getAuthenticatedUser, canUserAccessClientAsync } from '@/lib/teamAuth';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  try {
    const inferredClientId = params.id.startsWith('report-')
      ? params.id.slice('report-'.length)
      : '';

    try {
      const report = await prisma.monthlyReport.findUnique({
        where: { id: params.id },
        include: {
          client: true,
          posts: true,
        },
      });

      if (report) {
        if (user.role !== 'ADMIN') {
          const allowed = await canUserAccessClientAsync(user, report.clientId, [report.client?.name]);
          if (!allowed) {
            return NextResponse.json(
              { error: 'You are not assigned to this client account.' },
              { status: 403 }
            );
          }
        }
        return NextResponse.json(serializeData(report));
      }
    } catch (dbErr) {
      console.warn('Prisma DB query notice in report details, checking serverStore:', dbErr);
    }

    const serverRep = getServerReportById(params.id);
    if (serverRep) {
      if (user.role !== 'ADMIN') {
        const allowed = await canUserAccessClientAsync(user, serverRep.clientId);
        if (!allowed) {
          return NextResponse.json(
            { error: 'You are not assigned to this client account.' },
            { status: 403 }
          );
        }
      }
      return NextResponse.json(serverRep);
    }

    if (user.role !== 'ADMIN' && inferredClientId) {
      const allowed = await canUserAccessClientAsync(user, inferredClientId);
      if (!allowed) {
        return NextResponse.json(
          { error: 'You are not assigned to this client account.' },
          { status: 403 }
        );
      }
    }

    return NextResponse.json(createEmptyReport(inferredClientId));
  } catch (error) {
    console.error('Error fetching report:', error);
    return NextResponse.json(createEmptyReport(''));
  }
}

export async function PUT(
  request: Request,
  { params }: { params: { id: string } }
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const isAdmin = user.role === 'ADMIN';
    // Account Managers can only edit Goals, Insights, and Next Steps — pulled posts & metrics remain strictly read-only
    const {
      clientId: bodyClientId,
      goals,
      insights,
      nextSteps,
      startDate,
      endDate,
    } = body;
    const posts = isAdmin ? body.posts : undefined;

    const inferredClientId =
      bodyClientId ||
      (params.id.startsWith('report-') ? params.id.slice('report-'.length) : '');

    // 1. Always update backend serverStore immediately
    const existingServerReport =
      getServerReportById(params.id) ||
      (inferredClientId ? getServerReport(inferredClientId) : null) ||
      createEmptyReport(inferredClientId);

    const targetClientId = inferredClientId || existingServerReport.clientId;
    if (!isAdmin) {
      const allowed = await canUserAccessClientAsync(user, targetClientId);
      if (!allowed) {
        return NextResponse.json(
          { error: 'You can only edit reports for client accounts assigned to you.' },
          { status: 403 }
        );
      }
    }

    const mergedServerReport = {
      ...existingServerReport,
      id: params.id,
      clientId: inferredClientId || existingServerReport.clientId,
      ...(goals !== undefined ? { goals } : {}),
      ...(insights !== undefined ? { insights } : {}),
      ...(nextSteps !== undefined ? { nextSteps } : {}),
      ...(startDate !== undefined ? { startDate } : {}),
      ...(endDate !== undefined ? { endDate } : {}),
      ...(Array.isArray(posts) ? { posts } : {}),
    };

    if (mergedServerReport.clientId) {
      saveServerReport(mergedServerReport.clientId, mergedServerReport);
    }

    // 2. Persist in PostgreSQL via Prisma
    try {
      const updateData: any = {};
      if (goals !== undefined) updateData.goals = goals;
      if (insights !== undefined) updateData.insights = insights;
      if (nextSteps !== undefined) updateData.nextSteps = nextSteps;
      if (startDate !== undefined) updateData.startDate = new Date(startDate);
      if (endDate !== undefined) updateData.endDate = new Date(endDate);

      if (posts && Array.isArray(posts)) {
        await prisma.contentPost.deleteMany({ where: { reportId: params.id } });
        if (posts.length > 0) {
          await prisma.contentPost.createMany({
            data: posts.map((p: any) => ({
              reportId: params.id,
              platform: p.platform || 'instagram',
              postId:
                p.postId ||
                `post_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              title: p.title || null,
              permalink: p.permalink || null,
              contentFormat: p.contentFormat || 'Videos',
              viewsCount: Number(p.viewsCount) || 0,
              likesCount: Number(p.likesCount) || 0,
              commentsCount: Number(p.commentsCount) || 0,
              sharesCount: Number(p.sharesCount) || 0,
              thumbnailUrl: p.thumbnailUrl || null,
              isTopPerformer: Boolean(p.isTopPerformer),
              publishedAt: p.publishedAt ? new Date(p.publishedAt) : new Date(),
            })),
          });
        }
      }

      const updatedReport = await prisma.monthlyReport.update({
        where: { id: params.id },
        data: updateData,
        include: {
          client: true,
          posts: true,
        },
      });

      return NextResponse.json(serializeData(updatedReport));
    } catch (dbErr) {
      console.warn('DB update notice in report details (saved in backend serverStore):', dbErr);
      return NextResponse.json(mergedServerReport);
    }
  } catch (error) {
    console.error('Error updating report:', error);
    return NextResponse.json(
      { error: 'Failed to update report strategy fields' },
      { status: 500 }
    );
  }
}
