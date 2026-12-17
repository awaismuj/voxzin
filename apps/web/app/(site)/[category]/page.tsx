import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { ArticleList } from '@/components/article-list';
import { getArticles, getCategories } from '@/lib/api';
import { parsePage } from '@/lib/page';
import { getCategoryMetadata, SITE_NAME, SITE_URL } from '@/lib/site';

type Props = {
  params: Promise<{ category: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

export const revalidate = 300;

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { category: slug } = await params;
  const categories = await getCategories();
  const cat = categories.find((category) => category.slug === slug);
  if (!cat) return {};
  const page = parsePage((await searchParams).page);
  const canonical = page > 1 ? `/${cat.slug}/page/${page}` : `/${cat.slug}`;
  const { title, description } = getCategoryMetadata(cat, categories, page);
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      url: `${SITE_URL}${canonical}`,
      title: `${title} | ${SITE_NAME}`,
      description,
    },
  };
}

export default async function CategoryPage({ params, searchParams }: Props) {
  const { category: slug } = await params;
  const cat = (await getCategories()).find((category) => category.slug === slug);
  if (!cat) notFound();
  const page = parsePage((await searchParams).page);
  if (page > 1) permanentRedirect(`/${cat.slug}/page/${page}`);
  const data = await getArticles({ category: cat.slug, page });
  if (page > data.totalPages) notFound();
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <h1 className="font-serif text-4xl font-semibold">{cat.name}</h1>
      <p className="mt-2 max-w-2xl text-muted">{cat.description}</p>
      <div className="mt-8"><ArticleList data={data} basePath={`/${cat.slug}`} /></div>
    </div>
  );
}
