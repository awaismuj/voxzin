import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArticleList } from '@/components/article-list';
import { getArticles, getCategories } from '@/lib/api';
import { getCategoryMetadata } from '@/lib/site';

export const revalidate = 300;

type Props = { params: Promise<{ category: string; page: string }> };

function parsePageParam(raw: string) {
  const page = Number(raw);
  if (!Number.isInteger(page) || page < 2 || page > 1000) notFound();
  return page;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { category: slug, page: rawPage } = await params;
  const categories = await getCategories();
  const category = categories.find((item) => item.slug === slug);
  if (!category) notFound();
  const page = parsePageParam(rawPage);
  const { title, description } = getCategoryMetadata(category, categories, page);
  return {
    title,
    description,
    alternates: { canonical: `/${category.slug}/page/${page}` },
  };
}

export default async function CategoryPage({ params }: Props) {
  const { category: slug, page: rawPage } = await params;
  const category = (await getCategories()).find((item) => item.slug === slug);
  if (!category) notFound();
  const page = parsePageParam(rawPage);
  const data = await getArticles({ category: category.slug, page });
  if (page > data.totalPages) notFound();
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <h1 className="font-serif text-4xl font-semibold">{category.name} - Page {page}</h1>
      <p className="mt-2 max-w-2xl text-muted">{category.description}</p>
      <div className="mt-8"><ArticleList data={data} basePath={`/${category.slug}`} /></div>
    </div>
  );
}
