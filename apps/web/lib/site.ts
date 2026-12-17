export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://voxzin.com').replace(/\/+$/, '');
export const GOOGLE_SITE_VERIFICATION =
  process.env.GOOGLE_SITE_VERIFICATION?.trim().match(/^[A-Za-z0-9_=-]+$/)?.[0] ?? '';
export const SITE_NAME = 'VoxZin';
export const SITE_TAGLINE = "The Voice of What's Trending.";

export function truncateMetadataText(value: string, maxLength: number): string {
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length <= maxLength) return text;

  const boundary = text.lastIndexOf(' ', maxLength - 1);
  const end = boundary >= Math.floor(maxLength * 0.6) ? boundary : maxLength - 1;
  return `${text.slice(0, end).trimEnd()}…`;
}

export function getLatestDescription(page: number): string {
  return page > 1
    ? `Page ${page} of the latest news and reports from VoxZin. Browse recent stories across technology, business, sports, culture and more.`
    : 'Browse the latest news and reports from VoxZin, covering technology, business, sports, culture and more.';
}

export function getCategoryMetadata(
  category: { name: string; slug: string; description: string },
  categories: readonly { name: string; slug: string; description: string }[],
  page: number,
): { title: string; description: string } {
  const slugName = category.slug
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
  const duplicateName = categories.some(
    (other) => other.slug !== category.slug && other.name.trim().toLowerCase() === category.name.trim().toLowerCase(),
  );
  const title = duplicateName && slugName.toLowerCase() !== category.name.trim().toLowerCase()
    ? `${category.name} - ${slugName}`
    : category.name;
  const baseDescription = category.description.trim().length >= 40
    ? category.description
    : `Read the latest ${slugName.toLowerCase()} news, stories and analysis from VoxZin.`;

  return {
    title: page > 1 ? `${title} - Page ${page}` : title,
    description: truncateMetadataText(page > 1 ? `Page ${page}: ${baseDescription}` : baseDescription, 170),
  };
}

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
