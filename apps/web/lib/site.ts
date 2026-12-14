export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://voxzin.com').replace(/\/+$/, '');
export const GOOGLE_SITE_VERIFICATION =
  process.env.GOOGLE_SITE_VERIFICATION?.trim().match(/^[A-Za-z0-9_=-]+$/)?.[0] ?? '';
export const SITE_NAME = 'VoxZin';
export const SITE_TAGLINE = "The Voice of What's Trending.";

/** Turns /path or an uploaded-image path into a full https://... address (search engines need absolute URLs). */
export const absoluteUrl = (pathOrUrl: string) => new URL(pathOrUrl, `${SITE_URL}/`).toString();

export function getArticleCanonicalUrl(article: { slug: string; canonicalUrl: string | null }): string {
  const articleUrl = new URL(`/articles/${article.slug}`, SITE_URL);
  if (!article.canonicalUrl) return articleUrl.href;

  try {
    const canonical = new URL(article.canonicalUrl);
    if (!['http:', 'https:'].includes(canonical.protocol) || canonical.username || canonical.password) {
      return articleUrl.href;
    }

    const normalizedPath = (pathname: string) => pathname.replace(/\/+$/, '') || '/';
    if (
      canonical.origin === articleUrl.origin &&
      normalizedPath(canonical.pathname) === normalizedPath(articleUrl.pathname)
    ) {
      return articleUrl.href;
    }
    return canonical.href;
  } catch {
    return articleUrl.href;
  }
}

export function isCanonicalArticle(article: { slug: string; canonicalUrl: string | null }): boolean {
  return getArticleCanonicalUrl(article) === new URL(`/articles/${article.slug}`, SITE_URL).href;
}
