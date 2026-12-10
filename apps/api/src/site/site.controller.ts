import { Controller, Get, Header } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { hasIndexableTrendDescription } from '@voxzin/shared';
import type { M } from '../common/types';

@Controller()
export class SiteController {
  constructor(
    @InjectModel('SiteSettings') private readonly settings: M,
    @InjectModel('Article') private readonly articles: M,
    @InjectModel('Category') private readonly categories: M,
    @InjectModel('TrendingTopic') private readonly trendingTopics: M,
  ) {}

  @Get('settings')
  @Header('Cache-Control', 'public, s-maxage=300')
  async publicSettings() {
    const s = await this.settings.findOne({ key: 'main' }).select('brandName tagline contactEmail googleSiteVerification social').lean();
    return s ?? { brandName: 'VoxZin', tagline: "The Voice of What's Trending.", contactEmail: '', googleSiteVerification: '', social: {} };
  }

  @Get('sitemap')
  @Header('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600')
  async sitemap() {
    const filter = { status: 'published', publishedAt: { $lte: new Date() } };
    const [rows, activeCategories, articleCount, topics] = await Promise.all([
      this.articles
        .find(filter)
        .select('slug title publishedAt updatedAt canonicalUrl featuredImage.url')
        .sort({ publishedAt: -1 })
        .limit(50_000)
        .lean<{ slug: string; title: string; publishedAt: Date; updatedAt: Date; canonicalUrl?: string; featuredImage?: { url?: string } }[]>(),
      this.categories.find({ isActive: true }).select('_id slug').lean<{ _id: unknown; slug: string }[]>(),
      this.articles.countDocuments(filter),
      this.trendingTopics
        .find({ status: 'approved' })
        .select('slug lastUpdatedAt description')
        .sort({ lastUpdatedAt: -1 })
        .limit(50_000)
        .lean<{ slug: string; lastUpdatedAt: Date; description?: string }[]>(),
    ]);
    const counts = activeCategories.length
      ? await this.articles.aggregate<{ _id: unknown; count: number }>([
          { $match: { ...filter, category: { $in: activeCategories.map((c) => c._id) } } },
          { $group: { _id: '$category', count: { $sum: 1 } } },
        ])
      : [];
    const byCategory = new Map(counts.map((c) => [String(c._id), c.count]));
    const topicsBySlug = new Map<string, { slug: string; updatedAt: string }>();
    const seenTopicSlugs = new Set<string>();
    for (const topic of topics) {
      if (seenTopicSlugs.has(topic.slug) || !hasIndexableTrendDescription(topic.description)) continue;
      seenTopicSlugs.add(topic.slug);
      topicsBySlug.set(topic.slug, { slug: topic.slug, updatedAt: topic.lastUpdatedAt.toISOString() });
    }
    return {
      articles: rows.map((r) => ({
        slug: r.slug,
        title: r.title,
        publishedAt: r.publishedAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        canonicalUrl: r.canonicalUrl ?? null,
        imageUrl: r.featuredImage?.url ?? null,
      })),
      trendingTopics: [...topicsBySlug.values()],
      categories: activeCategories.map((c) => ({
        slug: c.slug,
        pages: Math.min(1000, Math.max(1, Math.ceil((byCategory.get(String(c._id)) ?? 0) / 12))),
      })),
      latestPages: Math.min(1000, Math.max(1, Math.ceil(articleCount / 12))),
    };
  }

  @Get('news-sitemap')
  @Header('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600')
  async newsSitemap() {
    const now = new Date();
    const cutoff = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    const articles = await this.articles
      .find({ status: 'published', publishedAt: { $gte: cutoff, $lte: now } })
      .select('slug title publishedAt canonicalUrl')
      .sort({ publishedAt: -1 })
      .limit(1000)
      .lean<{ slug: string; title: string; publishedAt: Date; canonicalUrl?: string }[]>();

    return {
      articles: articles.map((article) => ({
        slug: article.slug,
        title: article.title,
        publishedAt: article.publishedAt.toISOString(),
        canonicalUrl: article.canonicalUrl ?? null,
      })),
    };
  }
}
