'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FileEdit,
  AlertTriangle,
  Send,
  RotateCcw,
  MessageSquare,
  ChevronDown,
  ShieldCheck,
} from 'lucide-react';
import { MonthlyReportData, ReportReviewStatus } from '@/lib/types';

export interface ApprovalQueueItem {
  id: string;
  clientId: string;
  clientName: string;
  reviewStatus: ReportReviewStatus;
  submittedBy?: string | null;
  submittedAt?: string | null;
  reviewedBy?: string | null;
}

interface ReportReviewBannerProps {
  clientName: string;
  reviewStatus: ReportReviewStatus;
  submittedBy?: string | null;
  submittedAt?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNotes?: string | null;
  isAdmin: boolean;
  isUpdating: boolean;
  onAction: (
    action: 'SUBMIT' | 'APPROVE' | 'REQUEST_REVISION' | 'REOPEN_DRAFT',
    notes?: string
  ) => Promise<void>;
  approvalQueue?: ApprovalQueueItem[];
  onSelectClientFromQueue?: (clientId: string) => void;
}

function formatTimestamp(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const ReportReviewBanner: React.FC<ReportReviewBannerProps> = ({
  clientName,
  reviewStatus,
  submittedBy,
  submittedAt,
  reviewedBy,
  reviewedAt,
  reviewNotes,
  isAdmin,
  isUpdating,
  onAction,
  approvalQueue = [],
  onSelectClientFromQueue,
}) => {
  const [showRevisionInput, setShowRevisionInput] = useState(false);
  const [revisionText, setRevisionText] = useState(reviewNotes || '');
  const [showQueue, setShowQueue] = useState(false);

  const pendingQueueCount = approvalQueue.filter(
    (q) => q.reviewStatus === 'SUBMITTED'
  ).length;

  const statusConfig: Record<
    ReportReviewStatus,
    {
      label: string;
      badgeClass: string;
      containerClass: string;
      icon: React.ReactNode;
      description: string;
    }
  > = {
    DRAFT: {
      label: 'Draft — In Progress',
      badgeClass: 'bg-gray-100 text-gray-800 border-gray-300',
      containerClass: 'bg-white border-gray-200',
      icon: <FileEdit className="w-4 h-4 text-gray-600" />,
      description:
        'Add Goals, Insights, and Next Steps commentary below, then submit for Management review.',
    },
    SUBMITTED: {
      label: 'Pending Management Approval',
      badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
      containerClass: 'bg-amber-50/60 border-amber-200',
      icon: <Clock className="w-4 h-4 text-amber-600" />,
      description: submittedBy
        ? `Submitted by ${submittedBy}${submittedAt ? ` on ${formatTimestamp(submittedAt)}` : ''} — awaiting Management sign-off.`
        : 'Submitted by Account Manager — awaiting Management sign-off.',
    },
    REVISION_REQUESTED: {
      label: 'Revision Requested',
      badgeClass: 'bg-rose-100 text-rose-900 border-rose-300',
      containerClass: 'bg-rose-50/60 border-rose-200',
      icon: <AlertTriangle className="w-4 h-4 text-rose-600" />,
      description: reviewedBy
        ? `Revision requested by ${reviewedBy}${reviewedAt ? ` on ${formatTimestamp(reviewedAt)}` : ''}. Update commentary and resubmit.`
        : 'Management requested updates before final approval.',
    },
    APPROVED: {
      label: 'Approved by Management',
      badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      containerClass: 'bg-emerald-50/50 border-emerald-200',
      icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" />,
      description: reviewedBy
        ? `Approved by ${reviewedBy}${reviewedAt ? ` on ${formatTimestamp(reviewedAt)}` : ''} — finalized and ready to export as client PDF.`
        : 'Approved by Management — ready to download and send to client.',
    },
  };

  const current = statusConfig[reviewStatus] || statusConfig.DRAFT;

  const handleConfirmRevision = async () => {
    await onAction('REQUEST_REVISION', revisionText.trim());
    setShowRevisionInput(false);
  };

  return (
    <div
      className={`no-print rounded-2xl border p-4 sm:p-5 shadow-xs space-y-3 transition-colors ${current.containerClass}`}
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 shrink-0">{current.icon}</div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-extrabold uppercase tracking-wider text-gray-500">
                Report Status ({clientName}):
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${current.badgeClass}`}
              >
                {current.label}
              </span>
            </div>
            <p className="text-xs text-gray-600 mt-1">{current.description}</p>
          </div>
        </div>

        {/* Role-Aware Workflow Action Buttons */}
        <div className="flex items-center flex-wrap gap-2 shrink-0">
          {isAdmin && approvalQueue.length > 0 && (
            <button
              type="button"
              onClick={() => setShowQueue((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                pendingQueueCount > 0
                  ? 'bg-amber-950 text-amber-200 border-amber-800 hover:bg-amber-900'
                  : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Approval Queue ({pendingQueueCount} Pending)
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${showQueue ? 'rotate-180' : ''}`}
              />
            </button>
          )}

          {/* Account Manager & Admin: Submit for Review when Draft or Revision Requested */}
          {(reviewStatus === 'DRAFT' || reviewStatus === 'REVISION_REQUESTED') && (
            <button
              type="button"
              disabled={isUpdating}
              onClick={() => onAction('SUBMIT')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-gray-800 text-white text-xs font-extrabold rounded-xl transition-all cursor-pointer disabled:opacity-50 shadow-xs"
            >
              <Send className="w-3.5 h-3.5 text-emerald-400" />
              {isUpdating
                ? 'Submitting...'
                : reviewStatus === 'REVISION_REQUESTED'
                ? 'Resubmit for Approval'
                : 'Submit for Management Review'}
            </button>
          )}

          {/* Management (Admin) Only: Approve or Request Revision */}
          {isAdmin && reviewStatus !== 'APPROVED' && (
            <>
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => onAction('APPROVE')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold rounded-xl transition-all cursor-pointer disabled:opacity-50 shadow-xs"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {isUpdating ? 'Updating...' : 'Approve Report'}
              </button>

              {reviewStatus === 'SUBMITTED' && (
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => setShowRevisionInput((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 text-xs font-bold rounded-xl transition-all cursor-pointer disabled:opacity-50"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Request Revision
                </button>
              )}
            </>
          )}

          {/* Management (Admin) Only: Reopen Approved Report */}
          {isAdmin && reviewStatus === 'APPROVED' && (
            <button
              type="button"
              disabled={isUpdating}
              onClick={() => onAction('REOPEN_DRAFT')}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 text-xs font-bold rounded-xl transition-all cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reopen as Draft
            </button>
          )}
        </div>
      </div>

      {/* Revision Note Callout */}
      {reviewNotes && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
            reviewStatus === 'REVISION_REQUESTED'
              ? 'bg-rose-100/70 border-rose-300 text-rose-950'
              : 'bg-emerald-100/60 border-emerald-200 text-emerald-950'
          }`}
        >
          <MessageSquare className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-extrabold uppercase tracking-wider text-[10px] block">
              {reviewStatus === 'REVISION_REQUESTED'
                ? 'Management Revision Note:'
                : 'Management Approval Note:'}
            </span>
            <p className="font-medium mt-0.5">{reviewNotes}</p>
          </div>
        </div>
      )}

      {/* Inline Revision Feedback Box for Management */}
      {isAdmin && showRevisionInput && (
        <div className="p-3.5 rounded-xl bg-white border border-rose-200 space-y-2.5">
          <label className="block text-xs font-bold text-gray-800">
            Leave revision feedback for the Account Manager:
          </label>
          <textarea
            rows={2}
            value={revisionText}
            onChange={(e) => setRevisionText(e.target.value)}
            placeholder="e.g. Please expand the Insights section to explain the Reel engagement spike and add Q4 next steps..."
            className="w-full text-xs text-gray-900 bg-gray-50 border border-gray-300 rounded-xl p-2.5 outline-none focus:border-rose-500 resize-none"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowRevisionInput(false)}
              className="px-3 py-1.5 text-xs font-bold text-gray-600 hover:text-gray-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isUpdating}
              onClick={handleConfirmRevision}
              className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold rounded-xl cursor-pointer disabled:opacity-50"
            >
              Send Revision Request
            </button>
          </div>
        </div>
      )}

      {/* Management Approval Queue Drawer */}
      {isAdmin && showQueue && approvalQueue.length > 0 && (
        <div className="pt-3 border-t border-black/10 space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-gray-500">
            All Client Reports Review Status:
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {approvalQueue.map((item) => {
              const badge =
                statusConfig[item.reviewStatus]?.badgeClass ||
                statusConfig.DRAFT.badgeClass;
              const label =
                statusConfig[item.reviewStatus]?.label || 'Draft';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectClientFromQueue?.(item.clientId);
                    setShowQueue(false);
                  }}
                  className="p-2.5 rounded-xl bg-white hover:bg-gray-50 border border-gray-200 text-left flex items-center justify-between gap-2 transition-all cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-gray-900 truncate">
                      {item.clientName}
                    </div>
                    <div className="text-[10px] text-gray-500 truncate">
                      {item.submittedBy
                        ? `By ${item.submittedBy}`
                        : 'Not submitted yet'}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border shrink-0 ${badge}`}
                  >
                    {label.split('—')[0].trim()}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
