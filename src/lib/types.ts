export interface ClientData {
  id: string;
  name: string;
  logoUrl?: string | null;
  createdAt?: string;
  socialAccounts?: SocialAccountData[];
  reports?: MonthlyReportData[];
}

export interface SocialAccountData {
  id: string;
  clientId: string;
  platform: 'instagram' | 'tiktok';
  platformAccountId: string;
  accessToken: string;
  pageId?: string | null;
  pageName?: string | null;
  refreshToken?: string | null;
  tokenExpiresAt?: string | null;
}

export interface MetaPageItem {
  id: string;
  name: string;
  category?: string;
  access_token?: string;
  instagramBusinessAccount?: {
    id: string;
    username?: string;
    name?: string;
    followersCount?: number;
    profilePictureUrl?: string;
  } | null;
}

export interface ContentPostData {
  id: string;
  reportId?: string;
  platform: 'instagram' | 'tiktok';
  postId: string;
  title?: string;
  caption?: string;
  permalink?: string | null;
  contentFormat: 'Image' | 'Videos' | 'Graphic' | 'Stories';
  viewsCount: number;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  newFollowers?: number;
  thumbnailUrl?: string | null;
  isTopPerformer: boolean;
  publishedAt: string;
}

export type ReportReviewStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REVISION_REQUESTED';

export interface MonthlyReportData {
  id: string;
  clientId: string;
  client?: ClientData;
  startDate: string;
  endDate: string;
  goals: string[];
  insights: string[];
  nextSteps: string[];
  igFollowersGrowth: number;
  igViews: number | bigint;
  igViewsPctChange: number;
  igViewsPctBasis?: string;
  igEngagementRate: number;
  ttFollowersGrowth: number;
  ttViews: number | bigint;
  ttViewsPctChange: number;
  ttViewsPctBasis?: string;
  ttEngagementRate: number;
  reviewStatus?: ReportReviewStatus;
  submittedBy?: string | null;
  submittedAt?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNotes?: string | null;
  posts: ContentPostData[];
  createdAt?: string;
}

export interface FormatCount {
  format: 'Image' | 'Videos' | 'Graphic' | 'Stories';
  count: number;
}

export interface FormatComparisonItem {
  format: 'Image' | 'Videos' | 'Graphic' | 'Stories';
  instagram: number;
  tiktok: number;
  total: number;
}

export interface DistributionCount {
  platform: string;
  count: number;
  color?: string;
}

