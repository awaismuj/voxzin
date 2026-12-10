import Link from 'next/link';
import type { ArticleSummary } from '@voxzin/shared';
import { StoryFrame } from './story-frame';
import { StoryMeta } from './story-meta';

export const ARTICLE_CARD_SIZES =
  '(min-width: 1280px) 400px, (min-width: 1024px) calc((100vw - 5.5rem) / 3), (min-width: 640px) calc((100vw - 4.25rem) / 2), calc(100vw - 2rem)';

export const HOME_ARTICLE_CARD_SIZES =
  '(min-width: 1280px) 300px, (min-width: 1024px) calc((100vw - 6.75rem) / 4), (min-width: 640px) calc((100vw - 4.25rem) / 2), calc(100vw - 2rem)';

export function ArticleCard({
  article,
  sizes = ARTICLE_CARD_SIZES,
}: {
  article: ArticleSummary;
  sizes?: string;
}) {
  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg">
      <Link href={`/articles/${article.slug}`} className="flex h-full flex-col">
        <StoryFrame image={article.image} sizes={sizes} mode="card" />
        <div className="flex flex-1 flex-col p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent-ink">{article.category.name}</p>
          <h3 className="mt-1.5 line-clamp-3 text-lg font-bold leading-snug group-hover:text-accent-ink">{article.title}</h3>
          <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-muted">{article.excerpt}</p>
          <StoryMeta publishedAt={article.publishedAt} readingTime={article.readingTime} className="mt-auto pt-3 text-muted" />
        </div>
      </Link>
    </article>
  );
}
