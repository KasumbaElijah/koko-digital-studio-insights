import { NextResponse } from 'next/server';
import { prisma, serializeData } from '@/lib/prisma';
import { createEmptyReport } from '@/lib/mockData';
import {
  getServerReport,
  getServerReportById,
  saveServerReport,
} from '@/lib/serverStore';
import { getAuthenticatedUser, canUserAccessClientAsync } from '@/lib/teamAuth';
import { ReportReviewStatus } from '@/lib/types';

export const dynamic = 'force-dynamic';

type ReviewAction = 'SUBMIT' | 'APPROVE' | 'REQUEST_REVISION' | 'REOPEN_DRAFT';

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { success: false, error: 'Authentication required' },
      { status: 401 }
    );
  }

  try {
    const body = await request.json();
    const action = String(body.action || '').toUpperCase() as ReviewAction;
    const reviewNotes =
      typeof body.reviewNotes === 'string' ? body.reviewNotes.trim() : undefined;
    const bodyClientId =
      typeof body.clientId === 'string' ? body.clientId.trim() : '';
    const goals = Array.isArray(body.goals) ? body.goals : undefined;
    const insights = Array.isArray(body.insights) ? body.insights : undefined;
    const nextSteps = Array.isArray(body.nextSteps) ? body.nextSteps : undefined;
    const startDate = typeof body.startDate === 'string' ? body.startDate : undefined;
    const endDate = typeof body.endDate === 'string' ? body.endDate : undefined;

    if (!['SUBMIT', 'APPROVE', 'REQUEST_REVISION', 'REOPEN_DRAFT'].includes(action)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid review action. Use SUBMIT, APPROVE, REQUEST_REVISION, or REOPEN_DRAFT.',
        },
        { status: 400 }
      );
    }

    const isAdmin = user.role === 'ADMIN';

    // Only Management (ADMIN) can approve or request revisions
    if ((action === 'APPROVE' || action === 'REQUEST_REVISION') && !isAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: 'Only Management (Admin) can approve reports or request revisions.',
        },
        { status: 403 }
      );
    }

    const inferredClientId =
      bodyClientId ||
      (params.id.startsWith('report-') ? params.id.slice('report-'.length) : '');

    // Fetch existing report from PostgreSQL or serverStore
    let existingReport: any = null;
    try {
      const dbRep = await prisma.monthlyReport.findUnique({
        where: { id: params.id },
        include: { client: true, posts: true },
      });
      if (dbRep) {
        existingReport = serializeData(dbRep);
      }
    } catch {}

    if (!existingReport) {
      existingReport =
        getServerReportById(params.id) ||
        (inferredClientId ? getServerReport(inferredClientId) : null) ||
        createEmptyReport(inferredClientId);
    }

    const clientId = inferredClientId || existingReport.clientId || 'client-elijah-primary';
    if (!isAdmin) {
      const allowed = await canUserAccessClientAsync(user, clientId, [existingReport?.client?.name]);
      if (!allowed) {
        return NextResponse.json(
          {
            success: false,
            error: 'You can only submit or review reports for client accounts assigned to you.',
          },
          { status: 403 }
        );
      }
    }
    const currentStatus: ReportReviewStatus =
      (existingReport.reviewStatus as ReportReviewStatus) || 'DRAFT';

    // Account Managers cannot reopen an already-approved report without Management
    if (action === 'REOPEN_DRAFT' && !isAdmin && currentStatus === 'APPROVED') {
      return NextResponse.json(
        {
          success: false,
          error: 'Approved reports can only be reopened by Management (Admin).',
        },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    let nextStatus: ReportReviewStatus = currentStatus;
    let submittedBy = existingReport.submittedBy || null;
    let submittedAt = existingReport.submittedAt || null;
    let reviewedBy = existingReport.reviewedBy || null;
    let reviewedAt = existingReport.reviewedAt || null;
    let nextNotes = existingReport.reviewNotes || null;

    if (action === 'SUBMIT') {
      nextStatus = 'SUBMITTED';
      submittedBy = user.name;
      submittedAt = nowIso;
      if (currentStatus === 'REVISION_REQUESTED') {
        nextNotes = null;
      }
    } else if (action === 'APPROVE') {
      nextStatus = 'APPROVED';
      reviewedBy = user.name;
      reviewedAt = nowIso;
      nextNotes = reviewNotes || null;
      if (!submittedBy) {
        submittedBy = user.name;
        submittedAt = nowIso;
      }
    } else if (action === 'REQUEST_REVISION') {
      nextStatus = 'REVISION_REQUESTED';
      reviewedBy = user.name;
      reviewedAt = nowIso;
      nextNotes = reviewNotes || 'Management requested updates to commentary before final sign-off.';
    } else if (action === 'REOPEN_DRAFT') {
      nextStatus = 'DRAFT';
      reviewedBy = isAdmin ? user.name : reviewedBy;
      reviewedAt = isAdmin ? nowIso : reviewedAt;
    }

    const mergedReport = {
      ...existingReport,
      id: params.id,
      clientId,
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
      ...(goals !== undefined ? { goals } : {}),
      ...(insights !== undefined ? { insights } : {}),
      ...(nextSteps !== undefined ? { nextSteps } : {}),
      reviewStatus: nextStatus,
      submittedBy,
      submittedAt,
      reviewedBy,
      reviewedAt,
      reviewNotes: nextNotes,
    };

    // 1. Save to serverStore
    saveServerReport(clientId, mergedReport);

    // 2. Persist in PostgreSQL via Prisma
    try {
      await prisma.client.upsert({
        where: { id: clientId },
        update: {},
        create: {
          id: clientId,
          name: existingReport?.client?.name || 'Connected Client',
          logoUrl: '/logos/default.svg',
        },
      });

      const savedDb = await prisma.monthlyReport.upsert({
        where: { id: params.id },
        update: {
          ...(goals !== undefined ? { goals } : {}),
          ...(insights !== undefined ? { insights } : {}),
          ...(nextSteps !== undefined ? { nextSteps } : {}),
          reviewStatus: nextStatus,
          submittedBy,
          submittedAt: submittedAt ? new Date(submittedAt) : null,
          reviewedBy,
          reviewedAt: reviewedAt ? new Date(reviewedAt) : null,
          reviewNotes: nextNotes,
        },
        create: {
          id: params.id,
          clientId,
          startDate: mergedReport.startDate ? new Date(mergedReport.startDate) : new Date(),
          endDate: mergedReport.endDate ? new Date(mergedReport.endDate) : new Date(),
          goals: mergedReport.goals || [],
          insights: mergedReport.insights || [],
          nextSteps: mergedReport.nextSteps || [],
          igFollowersGrowth: Number(mergedReport.igFollowersGrowth) || 0,
          igViews: BigInt(Math.round(Number(mergedReport.igViews) || 0)),
          igViewsPctChange: Number(mergedReport.igViewsPctChange) || 0,
          igEngagementRate: Number(mergedReport.igEngagementRate) || 0,
          ttFollowersGrowth: Number(mergedReport.ttFollowersGrowth) || 0,
          ttViews: BigInt(Math.round(Number(mergedReport.ttViews) || 0)),
          ttViewsPctChange: Number(mergedReport.ttViewsPctChange) || 0,
          ttEngagementRate: Number(mergedReport.ttEngagementRate) || 0,
          reviewStatus: nextStatus,
          submittedBy,
          submittedAt: submittedAt ? new Date(submittedAt) : null,
          reviewedBy,
          reviewedAt: reviewedAt ? new Date(reviewedAt) : null,
          reviewNotes: nextNotes,
        },
        include: { client: true, posts: true },
      });

      return NextResponse.json({
        success: true,
        report: serializeData(savedDb),
      });
    } catch (dbErr) {
      console.warn('Prisma review status save notice (saved in serverStore):', dbErr);
      return NextResponse.json({
        success: true,
        report: mergedReport,
      });
    }
  } catch (error: any) {
    console.error('Error updating report review status:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to update report review status' },
      { status: 500 }
    );
  }
}
