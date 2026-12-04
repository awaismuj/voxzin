import { ArticleEditor } from '@/components/admin/article-editor';
import { adminGet, getMe } from '@/lib/admin-server';

export default async function NewArticle() {
  const [me, categories, authors] = await Promise.all([getMe(), adminGet<{ _id: string; name: string }[]>('/admin/categories'), adminGet<{ _id: string; name: string; slug: string }[]>('/admin/authors')]);
  return (
    <ArticleEditor role={me!.role} categories={categories} authors={authors} />
  );
}
