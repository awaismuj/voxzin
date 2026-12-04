'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { useEffect, useState } from 'react';
import { auditArticleHeadings, canTransition, getYouTubeVideoId, slugify, TRANSITIONS, type ArticleStatus, type Role } from '@voxzin/shared';
import { adminFetch } from '@/lib/admin-client';
import { StoryFrame } from '@/components/story-frame';
import { RichEditor } from './rich-editor';
import { MediaPicker } from './media-picker';
import { btn, btnGhost, card, input, label } from './ui';

export interface ArticleDoc {
  id?: string; title?: string; subtitle?: string; excerpt?: string; content?: string; category?: string; author?: string;
  tags?: string[]; sources?: { title: string; url: string }[]; featuredImage?: { url: string; alt: string };
  youtubeUrl?: string | null;
  seoTitle?: string; metaDescription?: string; socialTitle?: string; socialDescription?: string; focusKeyword?: string; canonicalUrl?: string; isFeatured?: boolean; isBreaking?: boolean;
  status?: ArticleStatus; slug?: string; aiAssisted?: boolean;
}
type Opt = { _id: string; name: string; slug?: string };
type TagSuggestion = { tag: string; topic: string; updatedAt: string; trendMetric: string | null };
type RelatedArticle = { id: string; title: string; slug: string; excerpt: string };
type SeoAssistantResult = {
  duplicates: { title: string[]; description: string[]; slug: boolean };
  related: RelatedArticle[];
};
type ArticleNavigation = {
  previous: { id: string; title: string } | null;
  next: { id: string; title: string } | null;
};

const parseSourceEntries = (text: string) =>
  text
    .replace(/```(?:text)?\s*/gi, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^Sources$/i.test(line) && !/^---+$/.test(line))
    .map((line) => {
      const match = line.match(/^(.*?)\s*\|\s*(\S+)\s*$/);
      return match
        ? { title: match[1]!.trim(), url: match[2]!.trim() }
        : { title: line, url: '' };
    });

function isHttpsUrl(value: string) {
  if (!value.startsWith('https://') || value.length > 2000) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const parseSources = (text: string) =>
  parseSourceEntries(text).filter((source) => source.title && isHttpsUrl(source.url));

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function markdownToArticleHtml(markdown: string) {
  const source = markdown.trim();
  if (!source) return '';

  const links: string[] = [];
  const withLinks = source.replace(/!?\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi, (_match, text: string, url: string) => {
    const token = `VOXZINLINKTOKEN${links.length}VOXZINEND`;
    links.push(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`);
    return token;
  });

  const inline = (value: string) => {
    let output = escapeHtml(value);
    output = output.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    output = output.replace(/__(.+?)__/g, '<strong>$1</strong>');
    output = output.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    output = output.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');
    output = output.replace(/VOXZINLINKTOKEN(\d+)VOXZINEND/g, (_match, index: string) => links[Number(index)] ?? '');
    return output;
  };

  const html: string[] = [];
  let paragraph: string[] = [];
  let listType: 'ul' | 'ol' | null = null;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    html.push(`<p>${inline(paragraph.join(' '))}</p>`);
    paragraph = [];
  };
  const closeList = () => {
    if (listType) html.push(`</${listType}>`);
    listType = null;
  };

  for (const rawLine of withLinks.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      closeList();
      continue;
    }
    const markdownHeading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (markdownHeading) {
      flushParagraph();
      closeList();
      const level = Math.max(2, markdownHeading[1]!.length);
      html.push(`<h${level}>${inline(markdownHeading[2]!)}</h${level}>`);
      continue;
    }
    const boldHeading = line.match(/^\*\*(.+)\*\*$/);
    if (boldHeading) {
      flushParagraph();
      closeList();
      html.push(`<h2>${inline(boldHeading[1]!)}</h2>`);
      continue;
    }
    const unordered = line.match(/^[-*]\s+(.+)$/);
    if (unordered) {
      flushParagraph();
      if (listType !== 'ul') { closeList(); html.push('<ul>'); listType = 'ul'; }
      html.push(`<li>${inline(unordered[1]!)}</li>`);
      continue;
    }
    const ordered = line.match(/^\d+[.)]\s+(.+)$/);
    if (ordered) {
      flushParagraph();
      if (listType !== 'ol') { closeList(); html.push('<ol>'); listType = 'ol'; }
      html.push(`<li>${inline(ordered[1]!)}</li>`);
      continue;
    }
    closeList();
    paragraph.push(line);
  }
  flushParagraph();
  closeList();
  return html.join('\n');
}

function getLabeledValue(text: string, labels: string[]) {
  const fieldLabels = [
    'Headline', 'Subtitle', 'Excerpt', 'Category', 'Tags', 'Featured Image Alt Text',
    'Featured Image URL', 'YouTube', 'YouTube URL', 'Focus Phrase', 'SEO Title',
    'Meta Description', 'Social Share Title', 'Social Share Description', 'Canonical URL',
    'Sources', 'SEO', 'SEO & Sharing', 'Body',
  ];
  const normalizeLabel = (line: string) =>
    line.trim().replace(/^[-*•]\s*/, '').replace(/^#+\s*/, '').replace(/^\*{1,2}|\*{1,2}$/g, '').replace(/:$/, '').trim().toLocaleLowerCase();
  const lines = text.replace(/\r/g, '').split('\n');
  const wanted = new Set(labels.map((label) => label.toLocaleLowerCase()));
  const start = lines.findIndex((line) => wanted.has(normalizeLabel(line)));
  if (start < 0) return '';

  const nextField = lines.findIndex((line, index) =>
    index > start && fieldLabels.some((label) => normalizeLabel(line) === label.toLocaleLowerCase()),
  );
  const end = nextField < 0 ? lines.length : nextField;
  const section = lines.slice(start + 1, end);
  while (section.length && /^-{3,}$/.test(section[0]!.trim())) section.shift();
  while (section.length && /^-{3,}$/.test(section.at(-1)!.trim())) section.pop();
  const value = section.join('\n').trim();
  if (labels.some((label) => label.toLocaleLowerCase() === 'sources')) {
    return value.replace(/^text\s*\n/i, '').replace(/^```(?:text)?\s*\n?/i, '').replace(/\n?```$/i, '').trim();
  }
  return value;
}

function getInlineLabeledValue(text: string, labels: string[]) {
  const lines = text.replace(/\r/g, '').split('\n');
  const wanted = new Set(labels.map((label) => label.toLocaleLowerCase()));
  for (const line of lines) {
    const candidate = line.trim().replace(/^[-*•]\s*/, '');
    const colon = candidate.indexOf(':');
    if (colon < 0) continue;

    const key = candidate.slice(0, colon)
      .replace(/\*{1,2}/g, '')
      .replace(/`/g, '')
      .replace(/\([^)]*\)/g, '')
      .trim()
      .toLocaleLowerCase();
    if (!wanted.has(key)) continue;

    return candidate.slice(colon + 1)
      .replace(/^\*{1,2}\s*/, '')
      .trim()
      .replace(/^`(.*)`$/, '$1');
  }
  return '';
}

function stripImportCodeFence(text: string) {
  return text.trim().replace(/^```(?:text|md|markdown)?\s*\n?/i, '').replace(/\n?```$/i, '').trim();
}

function resolveCategory(categoryName: string, categories: Opt[]) {
  const normalize = (value: string) => value.toLocaleLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\b(news|culture)\b/g, '')
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const choices = categoryName.split(/\s*\(or\s*/i).map((choice) => normalize(choice));
  for (const wanted of choices) {
    const category = categories.find((item) => normalize(item.name) === wanted)
      ?? categories.find((item) => wanted && new RegExp(`\\b${wanted.replace(/\s+/g, '\\s+')}\\b`).test(normalize(item.name)))
      ?? (wanted === 'cricket' ? categories.find((item) => normalize(item.name) === 'sports') : undefined);
    if (category) return category._id;
  }
  return '';
}

function articleText(html: string) {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:nbsp|#160);/gi, ' ')
    .replace(/&(?:amp|lt|gt|quot|#39);/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function ArticleEditor({ initial, categories, authors, role, navigation }: {
  initial?: ArticleDoc;
  categories: Opt[];
  authors: Opt[];
  role: Role;
  navigation?: ArticleNavigation;
}) {
  const router = useRouter();
  const defaultAuthorId = role === 'author' ? undefined : authors.find((author) => author.slug === 'voxzin')?._id;
  const [f, setF] = useState<ArticleDoc>({
    tags: [],
    sources: [],
    isFeatured: true,
    isBreaking: true,
    author: defaultAuthorId,
    ...initial,
  });
  const [sourceEntries, setSourceEntries] = useState((initial?.sources ?? []).map((source) => ({ ...source })));
  const [sourceError, setSourceError] = useState('');
  const [tagsText, setTagsText] = useState((initial?.tags ?? []).join(', '));
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [warnings, setWarnings] = useState<{ id: string; title: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [when, setWhen] = useState('');
  const [aiTask, setAiTask] = useState<'headlines' | 'outline' | 'summary' | 'seo' | 'readability'>('headlines');
  const [aiOut, setAiOut] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [tagSuggestions, setTagSuggestions] = useState<TagSuggestion[]>([]);
  const [tagSuggestionsBusy, setTagSuggestionsBusy] = useState(false);
  const [tagSuggestionsMessage, setTagSuggestionsMessage] = useState<{ kind: 'status' | 'error'; text: string } | null>(null);
  const [seoAssistant, setSeoAssistant] = useState<SeoAssistantResult | null>(null);
  const [seoAssistantError, setSeoAssistantError] = useState('');
  const [importText, setImportText] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const set = <K extends keyof ArticleDoc>(k: K, v: ArticleDoc[K]) => setF((p) => ({ ...p, [k]: v }));
  function showSourceError(message: string) {
    setSourceError(message);
    setMsg(null);
    setTab('edit');
    window.requestAnimationFrame(() => {
      document.getElementById('article-sources')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }
  const status = f.status ?? 'draft';
  const isAuthor = role === 'author';
  const locked = isAuthor && !['research', 'idea', 'draft'].includes(status) && Boolean(f.id);

  const payload = () => ({
    title: f.title, slug: f.slug || (f.title ? slugify(f.title) : undefined), subtitle: f.subtitle || undefined, excerpt: f.excerpt, content: f.content,
    categoryId: f.category, authorId: f.author || undefined,
    tags: tagsText.split(',').map((t) => t.trim()).filter(Boolean),
    sources: sourceEntries
      .filter((source) => source.title.trim() && isHttpsUrl(source.url.trim()))
      .map((source) => ({ title: source.title.trim(), url: source.url.trim() })),
    featuredImage: f.featuredImage?.url ? { url: f.featuredImage.url, alt: f.featuredImage.alt || f.title } : undefined,
    youtubeUrl: f.youtubeUrl?.trim() || null,
    seoTitle: f.seoTitle || undefined, metaDescription: f.metaDescription || undefined,
    socialTitle: f.socialTitle || undefined, socialDescription: f.socialDescription || undefined,
    focusKeyword: f.focusKeyword || undefined, canonicalUrl: f.canonicalUrl || undefined,
    isFeatured: Boolean(f.isFeatured), isBreaking: Boolean(f.isBreaking), aiAssisted: Boolean(f.aiAssisted),
  });

  async function save() {
    const incompleteSources = sourceEntries.some((source) => source.title.trim() || source.url.trim())
      && sourceEntries.some((source) =>
        Boolean(source.title.trim() || source.url.trim())
        && (!source.title.trim() || !isHttpsUrl(source.url.trim())),
      );
    if (incompleteSources) {
      showSourceError('Complete each source title and HTTPS URL, or remove the unfinished row before saving.');
      return;
    }
    setBusy(true); setMsg(null);
    setSourceError('');
    try {
      if (f.id) {
        const r = await adminFetch<{ warnings: { id: string; title: string }[] }>(`/admin/articles/${f.id}`, { method: 'PATCH', body: payload() });
        setWarnings(r.warnings ?? []);
        setMsg({ kind: 'ok', text: 'Saved.' });
        router.refresh();
      } else {
        const r = await adminFetch<{ id: string }>('/admin/articles', { method: 'POST', body: payload() });
        router.replace(`/admin/articles/${r.id}`);
      }
    } catch (e) { setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'Save failed' }); } finally { setBusy(false); }
  }

  async function move(to: ArticleStatus) {
    if (to === 'scheduled' && !sourceEntries.some((source) => source.title.trim() && isHttpsUrl(source.url.trim()))) {
      showSourceError('Add at least one source with a title and HTTPS URL before scheduling this article.');
      return;
    }
    if (to === 'scheduled' && sourceEntries.some((source) =>
      Boolean(source.title.trim() || source.url.trim())
      && (!source.title.trim() || !isHttpsUrl(source.url.trim())),
    )) {
      showSourceError('Complete each source title and HTTPS URL, or remove the unfinished row before scheduling.');
      return;
    }
    setBusy(true); setMsg(null);
    try {
      await adminFetch(`/admin/articles/${f.id}/transition`, { method: 'POST', body: { status: to, scheduledAt: to === 'scheduled' && when ? new Date(when).toISOString() : undefined } });
      set('status', to);
      setMsg({ kind: 'ok', text: `Moved to ${to.replace('_', ' ')}.` });
      router.refresh();
    } catch (e) { setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'Could not change status' }); } finally { setBusy(false); }
  }

  async function publishNow() {
    if (!sourceEntries.some((source) => source.title.trim() && isHttpsUrl(source.url.trim()))) {
      showSourceError('Add at least one source with a title and HTTPS URL before publishing this article.');
      return;
    }
    const incompleteSources = sourceEntries.some((source) =>
      Boolean(source.title.trim() || source.url.trim())
      && (!source.title.trim() || !isHttpsUrl(source.url.trim())),
    );
    if (incompleteSources) {
      showSourceError('Complete each source title and HTTPS URL, or remove the unfinished row before publishing.');
      return;
    }
    setSourceError('');
    setBusy(true);
    setMsg(null);
    try {
      let articleId = f.id;
      if (!articleId) {
        const created = await adminFetch<{ id: string; slug: string; warnings: { id: string; title: string }[] }>('/admin/articles', {
          method: 'POST',
          body: payload(),
        });
        articleId = created.id;
        setF((current) => ({ ...current, id: created.id, slug: created.slug }));
        setWarnings(created.warnings ?? []);
        router.replace(`/admin/articles/${created.id}`);
      }
      await adminFetch(`/admin/articles/${articleId}/publish`, { method: 'POST', body: payload() });
      set('status', 'published');
      setMsg({ kind: 'ok', text: 'Published.' });
      router.refresh();
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'Could not publish article' });
    } finally {
      setBusy(false);
    }
  }

  async function runAi() {
    setAiBusy(true);
    setAiOut('');
    try {
      const text = (f.content ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || `${f.title ?? ''}. ${f.excerpt ?? ''}`;
      const r = await adminFetch<{ text: string }>('/admin/ai/assist', { method: 'POST', body: { task: aiTask, text } });
      setAiOut(r.text);
      set('aiAssisted', true);
    } catch (e) { setAiOut(e instanceof Error ? e.message : 'AI request failed'); } finally { setAiBusy(false); }
  }

  function pickImage(image: { url: string; alt: string }) {
    set('featuredImage', image);
  }

  function buildImportedArticle(): {
    title: string;
    subtitle?: string;
    excerpt: string;
    content: string;
    categoryId?: string;
    authorId?: string;
    tags: string[];
    sources: { title: string; url: string }[];
    featuredImage?: { url: string; alt: string };
    youtubeUrl?: string | null;
    seoTitle?: string;
    metaDescription?: string;
    socialTitle?: string;
    socialDescription?: string;
    focusKeyword?: string;
    canonicalUrl?: string;
  } | null {
    setImportOpen(false);
    setMsg(null);
    const text = stripImportCodeFence(importText);
    if (!text) {
      setMsg({ kind: 'error', text: 'Paste article fields or JSON before importing.' });
      setImportOpen(true);
      return null;
    }

    let imported: Record<string, unknown> | null = null;
    if (text.startsWith('{')) {
      try { imported = JSON.parse(text) as Record<string, unknown>; } catch {
        setMsg({ kind: 'error', text: 'The pasted JSON is invalid.' });
        setImportOpen(true);
        return null;
      }
    }

    const get = (jsonKey: string, labels: string[]) => {
      if (imported && typeof imported[jsonKey] === 'string') return imported[jsonKey] as string;
      return getLabeledValue(text, labels) || getInlineLabeledValue(text, labels);
    };

    const title = get('title', ['Headline']);
    const subtitle = get('subtitle', ['Subtitle']);
    const excerpt = get('excerpt', ['Excerpt']);
    const body = get('content', ['Body']).replace(/^```(?:html|md|markdown)?\s*\n?/i, '').replace(/\n?```$/i, '').trim();
    const categoryName = get('category', ['Category']);
    const tags = get('tags', ['Tags']);
    const sources = get('sources', ['Sources']);
    const seoTitle = get('seoTitle', ['SEO title', 'SEO Title']);
    const metaDescription = get('metaDescription', ['Meta description', 'Meta Description']);
    const rawSocialTitle = get('socialTitle', ['Social share title', 'Social Share Title']);
    const socialTitle = rawSocialTitle.length > 70 ? rawSocialTitle.slice(0, 70).trimEnd() : rawSocialTitle;
    const socialDescription = get('socialDescription', ['Social share description', 'Social Share Description']);
    const focusKeyword = get('focusKeyword', ['Focus phrase', 'Focus Phrase']);
    const youtubeUrl = get('youtubeUrl', ['YouTube video', 'YouTube URL', 'YouTube']);
    const canonicalUrl = get('canonicalUrl', ['Canonical URL']);
    const seoSectionProvided = /^\s*(?:#+\s*)?(?:[-*•]\s*)?\*{0,2}SEO\s*&\s*Sharing\*{0,2}\s*$/im.test(text);
    const missingSeoFields = seoSectionProvided ? [
      !focusKeyword && 'Focus phrase',
      !seoTitle && 'SEO title',
      !metaDescription && 'Meta description',
      !rawSocialTitle && 'Social share title',
      !socialDescription && 'Social share description',
    ].filter((field): field is string => Boolean(field)) : [];
    const nestedImage = imported?.featuredImage;
    const imageUrl = get('featuredImageUrl', ['Featured Image URL'])
      || (typeof nestedImage === 'object' && nestedImage && typeof (nestedImage as { url?: unknown }).url === 'string'
        ? (nestedImage as { url: string }).url
        : '');
    const imageAlt = get('featuredImageAlt', ['Featured Image Alt Text', 'Featured image alt text'])
      || (typeof nestedImage === 'object' && nestedImage && typeof (nestedImage as { alt?: unknown }).alt === 'string'
        ? (nestedImage as { alt: string }).alt
        : '');

    const missingFields = [
      !title && 'Headline',
      !excerpt && 'Excerpt',
      !body && 'Body',
    ].filter((field): field is string => Boolean(field));
    if (missingFields.length) {
      setMsg({ kind: 'error', text: `Could not find ${missingFields.join(', ')}. Check that each field label is on its own line.` });
      setImportOpen(true);
      return null;
    }

    const categoryId = resolveCategory(categoryName, categories) || f.category || undefined;
    const tagsValue = Array.isArray(imported?.tags)
      ? (imported.tags as unknown[]).filter((tag): tag is string => typeof tag === 'string').join(', ')
      : tags;
    const sourcesValue = Array.isArray(imported?.sources)
      ? (imported.sources as { title?: string; url?: string }[]).map((source) => `${source.title ?? ''}${source.url ? ` | ${source.url}` : ''}`).join('\n')
      : sources;
    const importedTags = tagsValue.split(',').map((tag) => tag.trim()).filter(Boolean).slice(0, 10);
    const importedSources = parseSources(sourcesValue);
    const featuredImage = imageUrl
      ? { url: imageUrl, alt: imageAlt || title }
      : imageAlt && f.featuredImage?.url
        ? { url: f.featuredImage.url, alt: imageAlt }
        : f.featuredImage?.url
          ? { ...f.featuredImage }
          : undefined;
    const content = markdownToArticleHtml(body);

    setF((current) => ({
      ...current,
      title,
      subtitle: subtitle || undefined,
      excerpt,
      content,
      category: categoryId,
      youtubeUrl: youtubeUrl.trim() || null,
      seoTitle: seoTitle || undefined,
      metaDescription: metaDescription || undefined,
      socialTitle: socialTitle || undefined,
      socialDescription: socialDescription || undefined,
      focusKeyword: focusKeyword || undefined,
      canonicalUrl: canonicalUrl || undefined,
      featuredImage,
    }));
    setTagsText(importedTags.join(', '));
    setSourceEntries(parseSourceEntries(sourcesValue));
    setTab('edit');
    setMsg({
      kind: missingSeoFields.length ? 'error' : 'ok',
      text: [
        missingSeoFields.length
          ? `Article imported, but could not find these SEO fields: ${missingSeoFields.join(', ')}.`
          : 'Article fields imported, including all SEO and sharing fields. Review them before saving.',
        rawSocialTitle.length > 70 ? 'The social share title was shortened to its 70-character limit.' : '',
      ].filter(Boolean).join(' '),
    });
    return {
      title,
      subtitle: subtitle || undefined,
      excerpt,
      content,
      categoryId,
      authorId: f.author || undefined,
      tags: importedTags,
      sources: importedSources,
      featuredImage,
      youtubeUrl: youtubeUrl.trim() || null,
      seoTitle: seoTitle || undefined,
      metaDescription: metaDescription || undefined,
      socialTitle: socialTitle || undefined,
      socialDescription: socialDescription || undefined,
      focusKeyword: focusKeyword || undefined,
      canonicalUrl: canonicalUrl || undefined,
    };
  }

  function applyImport() {
    buildImportedArticle();
  }

  async function importAndCreateDraft() {
    const imported = buildImportedArticle();
    if (!imported) return;
    if (!imported.categoryId) {
      setMsg({ kind: 'error', text: 'Choose a valid Category such as Sports or add it to the category list first.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const r = await adminFetch<{ id: string }>('/admin/articles', {
        method: 'POST',
        body: { ...imported, aiAssisted: false, isFeatured: Boolean(f.isFeatured), isBreaking: Boolean(f.isBreaking) },
      });
      router.replace(`/admin/articles/${r.id}`);
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'Could not create draft' });
    } finally {
      setBusy(false);
    }
  }

  const next = f.id ? TRANSITIONS[status].filter((to) => canTransition(role, status, to)) : [];
  const canPublishNow = !isAuthor && (!f.id || canTransition(role, status, 'published'));
  const youtubeId = f.youtubeUrl ? getYouTubeVideoId(f.youtubeUrl) : null;
  const bodyText = articleText(f.content ?? '');
  const tagQuery = [f.title, f.excerpt, bodyText].filter(Boolean).join(' ').slice(0, 2000);
  const selectedTagKeys = new Set(tagsText.split(',').map((tag) => tag.trim().toLocaleLowerCase()).filter(Boolean));
  const visibleTagSuggestions = tagSuggestions.filter((suggestion) => !selectedTagKeys.has(suggestion.tag.toLocaleLowerCase()));
  const wordCount = bodyText ? bodyText.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu)?.length ?? 0 : 0;
  const seoTitle = f.seoTitle?.trim() || f.title?.trim() || '';
  const metaDescription = f.metaDescription?.trim() || f.excerpt?.trim() || '';
  const articleSlug = f.slug || (f.title ? slugify(f.title) : '');
  const socialTitle = f.socialTitle?.trim() || seoTitle;
  const socialDescription = f.socialDescription?.trim() || metaDescription;
  const focusKeyword = f.focusKeyword?.trim() ?? '';
  const validSourceCount = sourceEntries.filter((source) =>
    source.title.trim() && isHttpsUrl(source.url.trim()),
  ).length;
  const hasIncompleteSources = sourceEntries.some((source) =>
    Boolean(source.title.trim() || source.url.trim())
    && (!source.title.trim() || !isHttpsUrl(source.url.trim())),
  );
  const selectedTags = tagsText.split(',').map((tag) => tag.trim()).filter(Boolean);
  const categoryName = categories.find((category) => category._id === f.category)?.name;
  const authorName = authors.find((author) => author._id === f.author)?.name;
  const containsFocusKeyword = (value: string) => Boolean(focusKeyword && value.toLocaleLowerCase().includes(focusKeyword.toLocaleLowerCase()));
  const headingAudit = auditArticleHeadings(f.content ?? '');
  const bodyHtml = f.content ?? '';
  const hasInternalLink = [...bodyHtml.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi)]
    .some(([, href]) => href!.startsWith('/') && !href!.startsWith('//') || /^https?:\/\/(?:www\.)?voxzin\.com(?:\/|$)/i.test(href!));
  const openingParagraph = articleText(bodyHtml.match(/<p\b[^>]*>[\s\S]*?<\/p>/i)?.[0] ?? '');
  const bodyImages = [...bodyHtml.matchAll(/<img\b[^>]*>/gi)].map(([image]) => image);
  const everyImageHasAlt = bodyImages.every((image) => {
    const alt = image.match(/\balt=(["'])(.*?)\1/i)?.[2];
    return Boolean(alt?.trim());
  });
  const anchorTexts = [...bodyHtml.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)]
    .map(([, text]) => articleText(text ?? '').toLocaleLowerCase());
  const hasUnhelpfulLinkText = anchorTexts.some((text) => /^(?:click here|here|read more|this link)$/.test(text));
  const paragraphs = [...bodyHtml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(([, paragraph]) => articleText(paragraph ?? '').split(/\s+/).filter(Boolean).length);
  const phraseOccurrences = focusKeyword
    ? bodyText.toLocaleLowerCase().split(focusKeyword.toLocaleLowerCase()).length - 1
    : 0;
  const phraseRepeatedTooMuch = focusKeyword.length > 0
    && phraseOccurrences > Math.max(3, Math.floor(wordCount / 100))
    && phraseOccurrences / Math.max(1, wordCount) > 0.025;
  const duplicate = seoAssistant?.duplicates;
  const checks = [
    { label: 'SEO title is 15–65 characters', fix: 'Write a clear title that fits this range.', ready: seoTitle.length >= 15 && seoTitle.length <= 65 },
    { label: 'Meta description is 50–160 characters', fix: 'Summarize what the reader will find in this article.', ready: metaDescription.length >= 50 && metaDescription.length <= 160 },
    { label: 'Slug is short, readable, and hyphenated', fix: 'Use a few lowercase words separated by hyphens.', ready: Boolean(f.slug && f.slug.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(f.slug)) },
    { label: 'Choose a main search phrase', fix: 'Enter the central topic readers might search for.', ready: Boolean(focusKeyword) },
    { label: 'Phrase appears naturally in the title', fix: 'Include the phrase in the headline or SEO title where it reads naturally.', ready: !focusKeyword || containsFocusKeyword(`${f.title ?? ''} ${seoTitle}`) },
    { label: 'Phrase appears in the first paragraph', fix: 'Mention the topic near the start if it fits the story.', ready: !focusKeyword || containsFocusKeyword(openingParagraph) },
    { label: 'Search phrase is not repeated too often', fix: 'Replace repeated phrases with natural wording and useful detail.', ready: !phraseRepeatedTooMuch },
    { label: 'Long articles have section headings', fix: 'For longer stories, break the article into sections with helpful headings.', ready: wordCount <= 600 || headingAudit.sectionHeadingCount > 0 },
    { label: 'Paragraphs are easy to scan', fix: 'Split paragraphs longer than about 120 words.', ready: !paragraphs.some((length) => length > 120) },
    { label: 'Article has an image', fix: 'Add a relevant featured image if one helps explain the story.', ready: Boolean(f.featuredImage?.url || bodyImages.length) },
    { label: 'Every article image has alt text', fix: 'Describe each image in its alt-text field.', ready: everyImageHasAlt && (!f.featuredImage?.url || Boolean(f.featuredImage.alt.trim())) },
    { label: 'Link to a related article on your site', fix: 'Add a useful internal link where it helps the reader.', ready: hasInternalLink },
    { label: 'Link text describes its destination', fix: 'Replace vague text such as “click here” with a descriptive link.', ready: !hasUnhelpfulLinkText },
    { label: 'SEO title is not already in use', fix: duplicate?.title.length ? `This title matches: ${duplicate.title.join(', ')}.` : 'Make the title distinct from other articles.', ready: !duplicate?.title.length },
    { label: 'Meta description is not already in use', fix: duplicate?.description.length ? `This description matches: ${duplicate.description.join(', ')}.` : 'Write a description specific to this story.', ready: !duplicate?.description.length },
    { label: 'Slug is not already in use', fix: 'Choose another URL slug; old article URLs remain redirected.', ready: !duplicate?.slug },
  ];
  const readyChecks = checks.filter((check) => check.ready).length;
  const checklistScore = Math.round((readyChecks / checks.length) * 100);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      const query = new URLSearchParams();
      if (seoTitle) query.set('title', seoTitle);
      if (metaDescription) query.set('description', metaDescription);
      if (articleSlug) query.set('slug', articleSlug);
      if (focusKeyword) query.set('focusPhrase', focusKeyword);
      const relatedQuery = [f.title, f.excerpt].filter(Boolean).join(' ').slice(0, 500);
      if (relatedQuery) query.set('q', relatedQuery);
      if (f.id) query.set('excludeId', f.id);
      try {
        const result = await adminFetch<SeoAssistantResult>(`/admin/articles/seo-assistant?${query}`);
        if (active) {
          setSeoAssistant(result);
          setSeoAssistantError('');
        }
      } catch (error) {
        if (active) setSeoAssistantError(error instanceof Error ? error.message : 'SEO checks could not be loaded.');
      }
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [f.title, f.excerpt, f.metaDescription, f.slug, f.focusKeyword, f.id, seoTitle, metaDescription, focusKeyword, articleSlug]);

  async function suggestTags() {
    if (tagQuery.trim().length < 20) {
      setTagSuggestions([]);
      setTagSuggestionsMessage({ kind: 'status', text: 'Add a headline and more article text to get relevant suggestions.' });
      return;
    }
    setTagSuggestionsBusy(true);
    setTagSuggestions([]);
    setTagSuggestionsMessage(null);
    try {
      const query = new URLSearchParams({ q: tagQuery });
      const result = await adminFetch<{ items: TagSuggestion[] }>(`/admin/articles/tag-suggestions?${query}`);
      setTagSuggestions(result.items);
      if (result.items.length === 0) {
        setTagSuggestionsMessage({ kind: 'status', text: 'No matching approved trends from the last 30 days. Add tags manually if they help readers.' });
      }
    } catch (e) {
      setTagSuggestionsMessage({ kind: 'error', text: e instanceof Error ? e.message : 'Could not load trending tag suggestions.' });
    } finally {
      setTagSuggestionsBusy(false);
    }
  }

  function addTagSuggestion(tag: string) {
    const selected = tagsText.split(',').map((value) => value.trim()).filter(Boolean);
    if (selected.some((value) => value.toLocaleLowerCase() === tag.toLocaleLowerCase())) return;
    if (selected.length >= 10) {
      setTagSuggestionsMessage({ kind: 'error', text: 'Articles can have up to 10 tags.' });
      return;
    }
    setTagsText([...selected, tag].join(', '));
    setTagSuggestionsMessage({ kind: 'status', text: `Added “${tag}”. Review the tag before saving.` });
  }

  function addRelatedArticleLink(article: RelatedArticle) {
    const link = `<p><a href="/articles/${article.slug}">${escapeHtml(article.title)}</a></p>`;
    set('content', `${f.content ?? ''}${link}`);
    setMsg({ kind: 'ok', text: `Added a link to “${article.title}”. Save the article to keep it.` });
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <header className="sticky top-0 z-30 -mx-4 border-b border-line bg-bg/95 px-4 py-4 backdrop-blur sm:-mx-8 sm:px-8">
        <div className="flex flex-col justify-between gap-4 xl:flex-row xl:items-center">
          <div className="min-w-0">
            <Link href="/admin/articles" className="text-sm font-medium text-accent-ink hover:underline">← Back to Articles</Link>
            <h1 className="mt-2 font-serif text-2xl font-semibold tracking-tight sm:text-3xl">
              {f.id ? 'Edit Article' : 'Create New Article'}
            </h1>
            <p className="mt-1 text-sm text-muted">Create, optimize, and publish your next story.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void save()} disabled={busy || locked} className={btnGhost}>
              {busy ? 'Saving…' : f.id && status !== 'draft' ? 'Save changes' : 'Save Draft'}
            </button>
            <button
              type="button"
              onClick={() => setTab((current) => current === 'preview' ? 'edit' : 'preview')}
              className={btnGhost}
              aria-pressed={tab === 'preview'}
            >
              {tab === 'preview' ? 'Back to editor' : 'Preview'}
            </button>
            {canPublishNow && (
              <button type="button" onClick={() => void publishNow()} disabled={busy || locked} className={btn}>
                {busy ? 'Publishing…' : 'Publish Now'}
              </button>
            )}
          </div>
        </div>
        {locked && <p className="mt-3 text-sm text-muted">This article is with an editor, so it’s read-only for you.</p>}
        {msg && <p role={msg.kind === 'error' ? 'alert' : 'status'} className={`mt-3 text-sm ${msg.kind === 'error' ? 'text-red-600' : 'text-green-700 dark:text-green-400'}`}>{msg.text}</p>}
        {warnings.length > 0 && (
          <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            Possible duplicate coverage: {warnings.map((warning) => warning.title).join('; ')}
          </div>
        )}
      </header>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.8fr)_minmax(20rem,0.82fr)]">
        <main className="min-w-0 space-y-5">
          <section className={`${card} p-4 sm:p-5`}>
            <button
              type="button"
              className="flex w-full items-center justify-between gap-4 text-left"
              aria-expanded={importOpen}
              onClick={() => setImportOpen((open) => !open)}
            >
              <span>
                <span className="block font-semibold">Import article fields</span>
                <span className="mt-1 block text-sm text-muted">Paste a VoxZin article template or JSON to populate the editor.</span>
              </span>
              <span className="text-xl text-muted" aria-hidden="true">{importOpen ? '−' : '+'}</span>
            </button>
            {importOpen && (
              <div className="mt-4 space-y-3 border-t border-line pt-4">
                <label className={label} htmlFor="article-import">Article template / JSON</label>
                <textarea
                  id="article-import"
                  rows={10}
                  className={input}
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder={'**Headline**\nYour headline\n**Subtitle**\nYour subtitle\n**Excerpt**\nYour summary\n**Category**\nSports\n**Tags**\nCricket, Trending\n\n**Body**\nYour article body'}
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={btnGhost} onClick={applyImport} disabled={!importText.trim() || locked}>Import fields</button>
                  <button type="button" className={btn} onClick={() => void importAndCreateDraft()} disabled={!importText.trim() || busy || locked}>
                    {busy ? 'Creating…' : 'Import and create draft'}
                  </button>
                </div>
              </div>
            )}
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Article workspace</p>
              <p className="text-xs text-muted">{wordCount.toLocaleString()} words</p>
            </div>
            <div className="inline-flex rounded-lg border border-line bg-surface p-1" role="tablist" aria-label="Article view">
              {(['edit', 'preview'] as const).map((view) => (
                <button
                  key={view}
                  type="button"
                  role="tab"
                  aria-selected={tab === view}
                  onClick={() => setTab(view)}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium capitalize ${tab === view ? 'bg-navy text-white dark:bg-accent dark:text-navy' : 'text-muted hover:text-ink'}`}
                >
                  {view === 'edit' ? 'Write' : 'Preview'}
                </button>
              ))}
            </div>
          </div>

          {tab === 'preview' ? (
            <article className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
              {f.featuredImage?.url && (
                <StoryFrame image={f.featuredImage} sizes="(min-width: 1200px) 900px, 100vw" mode="card" className="rounded-none" />
              )}
              <div className="mx-auto max-w-3xl px-5 py-7 sm:px-10 sm:py-10">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium uppercase tracking-wide text-muted">
                  {categoryName && <span>{categoryName}</span>}
                  {authorName && <span>By {authorName}</span>}
                  <span className="capitalize">{status.replace('_', ' ')}</span>
                </div>
                <h2 className="mt-3 font-serif text-3xl font-semibold leading-tight sm:text-5xl">{f.title || 'Your headline will appear here'}</h2>
                {f.subtitle && <p className="mt-4 font-serif text-xl leading-relaxed text-muted sm:text-2xl">{f.subtitle}</p>}
                {f.excerpt && <p className="mt-5 border-l-2 border-accent pl-4 text-base leading-relaxed text-muted">{f.excerpt}</p>}
                {selectedTags.length > 0 && (
                  <div className="mt-5 flex flex-wrap gap-2" aria-label="Article tags">
                    {selectedTags.map((tag) => <span key={tag} className="rounded-full bg-bg px-3 py-1 text-xs text-muted">{tag}</span>)}
                  </div>
                )}
                {youtubeId && (
                  <div className="mt-6 aspect-video overflow-hidden rounded-xl bg-black">
                    <iframe
                      src={`https://www.youtube-nocookie.com/embed/${youtubeId}`}
                      title={`YouTube video: ${f.title || 'article video'}`}
                      loading="lazy"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      referrerPolicy="strict-origin-when-cross-origin"
                      allowFullScreen
                      className="size-full"
                    />
                  </div>
                )}
                {f.content ? (
                  <div className="article-body mt-8" dangerouslySetInnerHTML={{ __html: f.content }} />
                ) : (
                  <p className="mt-8 text-sm text-muted">Your article body preview will appear here as you write.</p>
                )}
                {sourceEntries.some((source) => source.title.trim() && isHttpsUrl(source.url.trim())) && (
                  <section className="mt-10 border-t border-line pt-5">
                    <h3 className="text-sm font-semibold">Sources</h3>
                    <ul className="mt-3 space-y-2 text-sm">
                      {sourceEntries.filter((source) => source.title.trim() && isHttpsUrl(source.url.trim())).map((source, index) => (
                        <li key={`${source.url}-${index}`}>
                          <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-accent-ink underline underline-offset-2">{source.title}</a>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            </article>
          ) : (
            <div className="space-y-5">
              <fieldset disabled={locked} className="space-y-5">
                <section className={`${card} space-y-5`}>
                  <div>
                    <h2 className="section-title text-lg font-semibold">Article details</h2>
                    <p className="mt-1 text-sm text-muted">Start with the story’s core information. Required fields are marked.</p>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label className={label} htmlFor="title">Headline <span className="text-red-600">*</span></label>
                      <span className="text-xs text-muted">{(f.title ?? '').length}/200</span>
                    </div>
                    <input
                      id="title"
                      className={`${input} py-3 font-serif text-xl sm:text-2xl`}
                      value={f.title ?? ''}
                      maxLength={200}
                      required
                      onChange={(e) => set('title', e.target.value)}
                      placeholder="Write a clear, specific headline"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label className={label} htmlFor="sub">Subtitle <span className="font-normal text-muted">(optional)</span></label>
                      <span className="text-xs text-muted">{(f.subtitle ?? '').length}/300</span>
                    </div>
                    <input id="sub" className={input} value={f.subtitle ?? ''} maxLength={300} onChange={(e) => set('subtitle', e.target.value)} placeholder="Add context that complements the headline" />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label className={label} htmlFor="exc">Excerpt <span className="text-red-600">*</span></label>
                      <span className="text-xs text-muted">{(f.excerpt ?? '').length}/400</span>
                    </div>
                    <textarea id="exc" rows={3} className={input} value={f.excerpt ?? ''} maxLength={400} required onChange={(e) => set('excerpt', e.target.value)} placeholder="Summarize the story for article cards and previews" />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label className={label} htmlFor="youtubeUrl">YouTube video <span className="font-normal text-muted">(optional)</span></label>
                      {youtubeId && <span className="text-xs font-medium text-green-700 dark:text-green-400">Valid video link</span>}
                    </div>
                    <input
                      id="youtubeUrl"
                      type="url"
                      className={input}
                      value={f.youtubeUrl ?? ''}
                      onChange={(e) => set('youtubeUrl', e.target.value || null)}
                      placeholder="https://www.youtube.com/watch?v=..."
                      aria-describedby="youtube-help"
                    />
                    <p id="youtube-help" className="mt-1 text-xs text-muted">Watch, youtu.be, Shorts, or live links are supported.</p>
                    {f.youtubeUrl && !youtubeId && <p role="alert" className="mt-1 text-sm text-red-600">Enter a valid HTTPS YouTube video URL.</p>}
                  </div>
                </section>

                <section className={`${card} space-y-4`}>
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                      <h2 className="section-title text-lg font-semibold">Article body</h2>
                      <p className="mt-1 text-sm text-muted">Write and format the full story. Changes appear in the preview.</p>
                    </div>
                    <span className="text-xs text-muted">{wordCount.toLocaleString()} words</span>
                  </div>
                  <RichEditor value={f.content ?? ''} onChange={(html) => set('content', html)} />
                </section>

                <section id="article-sources" className={`${card} space-y-4`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="section-title text-lg font-semibold">Sources &amp; references</h2>
                      <p className="mt-1 text-sm text-muted">Add source title and HTTPS URL for each reference. At least one valid source is required to schedule or publish.</p>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${validSourceCount ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-800'}`}>
                      {validSourceCount ? `${validSourceCount} valid ${validSourceCount === 1 ? 'source' : 'sources'}` : 'Source required to publish'}
                    </span>
                  </div>
                  {sourceEntries.length === 0 && <p className="rounded-md bg-bg p-3 text-sm text-muted">No sources added yet. Add a source before scheduling or publishing.</p>}
                  <div className="space-y-3">
                    {sourceEntries.map((source, index) => {
                      const sourceIsIncomplete = Boolean(source.title.trim() || source.url.trim())
                        && (!source.title.trim() || !isHttpsUrl(source.url.trim()));
                      return (
                        <div key={`source-${index}`} className="rounded-lg border border-line bg-bg/60 p-3 sm:p-4">
                          <div className="mb-3 flex items-center justify-between gap-3">
                            <p className="text-sm font-semibold">Source {index + 1}</p>
                            <button
                              type="button"
                              className="rounded px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                              onClick={() => {
                                setSourceEntries((current) => current.filter((_, entryIndex) => entryIndex !== index));
                                setSourceError('');
                              }}
                              disabled={locked}
                              aria-label={`Remove source ${index + 1}`}
                            >
                              Remove
                            </button>
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <label className={label} htmlFor={`source-title-${index}`}>Source title</label>
                              <input
                                id={`source-title-${index}`}
                                className={input}
                                maxLength={200}
                                value={source.title}
                                onChange={(e) => {
                                  setSourceEntries((current) => current.map((entry, entryIndex) => entryIndex === index ? { ...entry, title: e.target.value } : entry));
                                  setSourceError('');
                                }}
                                placeholder="Article, report, or announcement title"
                              />
                            </div>
                            <div>
                              <label className={label} htmlFor={`source-url-${index}`}>Source URL</label>
                              <input
                                id={`source-url-${index}`}
                                type="url"
                                className={input}
                                value={source.url}
                                aria-invalid={sourceIsIncomplete}
                                onChange={(e) => {
                                  setSourceEntries((current) => current.map((entry, entryIndex) => entryIndex === index ? { ...entry, url: e.target.value } : entry));
                                  setSourceError('');
                                }}
                                placeholder="https://example.com/article"
                              />
                            </div>
                          </div>
                          {sourceIsIncomplete && <p className="mt-2 text-xs text-red-600">Add both a title and a valid HTTPS URL, or remove this source row.</p>}
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className={btnGhost}
                    onClick={() => {
                      setSourceEntries((current) => [...current, { title: '', url: '' }]);
                      setSourceError('');
                    }}
                    disabled={locked || sourceEntries.length >= 30}
                  >
                    + Add source
                  </button>
                  {sourceEntries.length >= 30 && <p className="text-xs text-muted">A maximum of 30 sources is allowed.</p>}
                  {hasIncompleteSources && !sourceError && <p className="text-sm text-amber-700">Finish or remove incomplete sources before saving.</p>}
                  {sourceError && <p role="alert" className="text-sm text-red-600">{sourceError}</p>}
                  <p className="text-xs text-muted">For pasted templates, use one source per line in the format: Title | https://link</p>
                </section>
              </fieldset>
            </div>
          )}
        </main>

        <aside className="min-w-0 space-y-5">
          <section className={`${card} space-y-4`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Publishing</p>
                <h2 className="mt-1 text-lg font-semibold capitalize">{f.id ? status.replace('_', ' ') : 'New draft'}</h2>
              </div>
              <span className="rounded-full bg-bg px-3 py-1 text-xs font-medium capitalize text-muted">{f.id ? status.replace('_', ' ') : 'Unsaved'}</span>
            </div>
            {navigation && (
              <nav aria-label="Article navigation" className="flex flex-wrap gap-2 border-t border-line pt-3">
                {navigation.previous
                  ? <Link className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-bg" href={`/admin/articles/${navigation.previous.id}`} title={navigation.previous.title}>← Previous</Link>
                  : <span className="rounded-md border border-line px-3 py-1.5 text-xs text-muted">← Previous</span>}
                {navigation.next
                  ? <Link className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-bg" href={`/admin/articles/${navigation.next.id}`} title={navigation.next.title}>Next →</Link>
                  : <span className="rounded-md border border-line px-3 py-1.5 text-xs text-muted">Next →</span>}
              </nav>
            )}
            {next.length > 0 && (
              <div className="space-y-2 border-t border-line pt-3">
                {next.includes('scheduled') && (
                  <div>
                    <label className={label} htmlFor="publish-time">Schedule time</label>
                    <input id="publish-time" type="datetime-local" className={input} value={when} onChange={(e) => setWhen(e.target.value)} />
                  </div>
                )}
                {next.filter((to) => to !== 'published').map((to) => (
                  <button key={to} type="button" disabled={busy || locked || (to === 'scheduled' && !when)} onClick={() => void move(to)} className={`${btnGhost} w-full capitalize`}>
                    {`Move to ${to.replace('_', ' ')}`}
                  </button>
                ))}
              </div>
            )}
            {canPublishNow && <p className="text-xs text-muted">Publishing saves your latest edits. A source is required; SEO recommendations never block publication.</p>}
          </section>

          <fieldset disabled={locked} className="space-y-5">
            <section className={`${card} space-y-5`}>
              <div>
                <h2 className="section-title text-lg font-semibold">Article settings</h2>
                <p className="mt-1 text-sm text-muted">Organize and distribute this story.</p>
              </div>
              <div>
                <label className={label} htmlFor="cat">Category <span className="text-red-600">*</span></label>
                <select id="cat" className={input} value={f.category ?? ''} onChange={(e) => set('category', e.target.value)}>
                  <option value="">Choose a category</option>{categories.map((category) => <option key={category._id} value={category._id}>{category.name}</option>)}
                </select>
              </div>
              {!isAuthor && (
                <div>
                  <label className={label} htmlFor="auth">Author</label>
                  <select id="auth" className={input} value={f.author ?? ''} onChange={(e) => set('author', e.target.value)}>
                    <option value="">Choose author</option>{authors.map((author) => <option key={author._id} value={author._id}>{author.name}{author.slug === 'voxzin' ? ' (default)' : ''}</option>)}
                  </select>
                </div>
              )}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className={label} htmlFor="tags">Tags <span className="font-normal text-muted">(up to 10)</span></label>
                  <button type="button" className={`${btnGhost} px-2.5 py-1.5 text-xs`} onClick={() => void suggestTags()} disabled={tagSuggestionsBusy || locked}>
                    {tagSuggestionsBusy ? 'Finding suggestions…' : 'Suggest trending tags'}
                  </button>
                </div>
                <input id="tags" className={input} value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="Separate tags with commas" />
                <p className="text-xs text-muted">Suggestions match this story to recently approved VoxZin trends. Review each tag before adding.</p>
                {visibleTagSuggestions.length > 0 && (
                  <div className="rounded-lg border border-line bg-bg/60 p-3">
                    <p className="text-xs font-semibold text-muted">Suggested tags · select to add</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {visibleTagSuggestions.map((suggestion) => (
                        <button
                          key={`${suggestion.tag}-${suggestion.topic}`}
                          type="button"
                          className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs hover:border-accent hover:text-accent-ink disabled:opacity-50"
                          onClick={() => addTagSuggestion(suggestion.tag)}
                          disabled={locked || selectedTagKeys.size >= 10}
                          aria-label={`Add suggested tag ${suggestion.tag} from trending topic ${suggestion.topic}`}
                          title={`Trending topic: ${suggestion.topic}${suggestion.trendMetric ? ` · ${suggestion.trendMetric}` : ''}`}
                        >
                          + {suggestion.tag}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {tagSuggestionsMessage && <p role={tagSuggestionsMessage.kind === 'error' ? 'alert' : 'status'} className={`text-xs ${tagSuggestionsMessage.kind === 'error' ? 'text-red-600' : 'text-muted'}`}>{tagSuggestionsMessage.text}</p>}
              </div>

              <div className="border-t border-line pt-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold">Featured image</h3>
                    <p className="mt-1 text-xs text-muted">Choose an existing image or upload a new one. Preview uses a 16:9 frame.</p>
                  </div>
                  <MediaPicker triggerLabel={f.featuredImage?.url ? 'Change image' : 'Choose image'} onSelect={pickImage} />
                </div>
                {f.featuredImage?.url ? (
                  <>
                    <StoryFrame image={f.featuredImage} sizes="(min-width: 1280px) 25vw, (min-width: 768px) 40vw, 100vw" mode="card" className="mt-3 rounded-lg" />
                    <label className={`${label} mt-3`} htmlFor="featured-image-alt">Image alt text</label>
                    <input id="featured-image-alt" maxLength={300} className={input} value={f.featuredImage.alt} onChange={(e) => set('featuredImage', { url: f.featuredImage!.url, alt: e.target.value })} placeholder="Describe what the image shows" />
                    <p className="mt-1 text-right text-xs text-muted">{f.featuredImage.alt.length}/300</p>
                  </>
                ) : (
                  <div className="mt-3 grid aspect-video place-items-center rounded-lg border border-dashed border-line bg-bg text-sm text-muted">No featured image selected</div>
                )}
              </div>
              {!isAuthor && (
                <div className="space-y-3 border-t border-line pt-4">
                  <label className="flex items-start gap-3 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={Boolean(f.isFeatured)} onChange={(e) => set('isFeatured', e.target.checked)} />
                    <span><span className="block font-medium">Featured on homepage</span><span className="mt-0.5 block text-xs text-muted">Show this story in the homepage featured area.</span></span>
                  </label>
                  <label className="flex items-start gap-3 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={Boolean(f.isBreaking)} onChange={(e) => set('isBreaking', e.target.checked)} />
                    <span><span className="block font-medium">Show in breaking ticker</span><span className="mt-0.5 block text-xs text-muted">Use only for genuinely urgent developments.</span></span>
                  </label>
                </div>
              )}
            </section>

            <section className={card}>
              <details open className="group">
                <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
                  <span>
                    <span className="section-title block text-lg font-semibold">SEO &amp; social sharing</span>
                    <span className="mt-1 block text-sm text-muted">Search fields, social previews, and editorial checks.</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="rounded-full bg-bg px-3 py-1 text-sm font-semibold text-accent-ink">{checklistScore}/100</span>
                    <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-180">⌄</span>
                  </span>
                </summary>
                <div className="mt-5 space-y-5 border-t border-line pt-5">
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label className={label} htmlFor="focus-keyword">Focus phrase <span className="font-normal text-muted">(optional)</span></label>
                      <span className="text-xs text-muted">{(f.focusKeyword ?? '').length}/80</span>
                    </div>
                    <input id="focus-keyword" maxLength={80} className={input} value={f.focusKeyword ?? ''} onChange={(e) => set('focusKeyword', e.target.value)} placeholder="Main topic readers may search for" />
                    <p className="mt-1 text-xs text-muted">Use one natural phrase to guide editorial checks.</p>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label className={label} htmlFor="article-slug">URL slug</label>
                      <span className={`text-xs ${/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(articleSlug) && articleSlug.length <= 80 ? 'text-green-700 dark:text-green-400' : 'text-muted'}`}>{articleSlug.length}/120</span>
                    </div>
                    <input id="article-slug" maxLength={120} className={input} value={articleSlug} onChange={(e) => set('slug', e.target.value)} placeholder="short-readable-url" />
                    <p className="mt-1 text-xs text-muted">Use lowercase words separated by hyphens. Published URL changes keep the old URL working with a redirect.</p>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label className={label} htmlFor="seot">SEO title</label>
                      <span className={`text-xs ${seoTitle.length >= 15 && seoTitle.length <= 65 ? 'text-green-700 dark:text-green-400' : 'text-amber-700'}`}>{seoTitle.length}/65</span>
                    </div>
                    <input id="seot" maxLength={70} className={input} value={f.seoTitle ?? ''} onChange={(e) => set('seoTitle', e.target.value)} placeholder={f.title || 'Search result headline'} />
                    <p className="mt-1 text-xs text-muted">Leave blank to use the headline. Recommended: 15–65 characters.</p>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label className={label} htmlFor="seod">Meta description</label>
                      <span className={`text-xs ${metaDescription.length >= 50 && metaDescription.length <= 160 ? 'text-green-700 dark:text-green-400' : 'text-amber-700'}`}>{metaDescription.length}/160</span>
                    </div>
                    <textarea id="seod" rows={3} maxLength={170} className={input} value={f.metaDescription ?? ''} onChange={(e) => set('metaDescription', e.target.value)} placeholder={f.excerpt || 'Summarize what readers will learn'} />
                    <p className="mt-1 text-xs text-muted">Leave blank to use the excerpt. Search engines may choose a different snippet.</p>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label className={label} htmlFor="social-title">Social share title <span className="font-normal text-muted">(optional)</span></label>
                      <span className="text-xs text-muted">{(f.socialTitle ?? '').length}/70</span>
                    </div>
                    <input id="social-title" maxLength={70} className={input} value={f.socialTitle ?? ''} onChange={(e) => set('socialTitle', e.target.value)} placeholder={seoTitle || 'Title shown when shared'} />
                    <p className="mt-1 text-xs text-muted">Leave blank to reuse the SEO title.</p>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label className={label} htmlFor="social-description">Social share description <span className="font-normal text-muted">(optional)</span></label>
                      <span className="text-xs text-muted">{socialDescription.length}/200</span>
                    </div>
                    <textarea id="social-description" rows={3} maxLength={200} className={input} value={f.socialDescription ?? ''} onChange={(e) => set('socialDescription', e.target.value)} placeholder={metaDescription || 'Description shown when shared'} />
                    <p className="mt-1 text-xs text-muted">Leave blank to reuse the search description.</p>
                  </div>

                  <div aria-label="Search result preview" className="overflow-hidden rounded-lg border border-line">
                    <div className="flex items-center justify-between border-b border-line bg-bg px-3 py-2">
                      <span className="text-xs font-semibold">Search preview</span>
                      <span className="text-[10px] uppercase tracking-wide text-muted">Google</span>
                    </div>
                    <div className="bg-white p-4 text-[#202124]">
                      <p className="text-xs text-[#5f6368]">voxzin.com › articles › {articleSlug || 'article-url'}</p>
                      <p className="mt-1 line-clamp-1 text-xl leading-snug text-[#1a0dab]">{seoTitle || 'Search result title'}</p>
                      <p className="mt-1 line-clamp-2 text-sm text-[#4d5156]">{metaDescription || 'A concise summary of this article will appear here.'}</p>
                    </div>
                  </div>
                  <div aria-label="Social sharing preview" className="overflow-hidden rounded-lg border border-line">
                    <div className="border-b border-line bg-bg px-3 py-2">
                      <span className="text-xs font-semibold">Social share preview · Open Graph</span>
                    </div>
                    {f.featuredImage?.url && <div className="relative aspect-[1.91/1] bg-bg"><Image src={f.featuredImage.url} alt="" fill sizes="(min-width: 1280px) 25vw, 100vw" className="object-cover" /></div>}
                    <div className="space-y-1 bg-surface p-3">
                      <p className="text-[11px] uppercase tracking-wide text-muted">voxzin.com</p>
                      <p className="line-clamp-2 text-sm font-semibold">{socialTitle || 'Story headline'}</p>
                      <p className="line-clamp-2 text-xs text-muted">{socialDescription || 'Story summary shown when shared.'}</p>
                    </div>
                  </div>

                  <div className="rounded-lg border border-line bg-bg/60 p-4">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <h3 className="font-semibold">Editorial SEO checklist</h3>
                      <span className="font-semibold text-accent-ink">{readyChecks}/{checks.length}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted">Based on this article’s content and duplicate checks—not a search ranking prediction. Recommendations do not block publishing.</p>
                    <ul className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-1 text-xs">
                      {checks.map((check) => (
                        <li key={check.label} className="flex items-start gap-2">
                          <span aria-hidden="true" className={check.ready ? 'text-green-700 dark:text-green-400' : 'text-amber-700'}>{check.ready ? '✓' : '!'}</span>
                          <span className={check.ready ? 'text-muted' : 'text-ink'}>
                            <span className="block">{check.label}</span>
                            {!check.ready && <span className="mt-0.5 block text-muted">Next: {check.fix}</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {seoAssistantError && <p role="status" className="mt-3 text-xs text-amber-700">Live duplicate checks and related article suggestions are temporarily unavailable: {seoAssistantError}</p>}
                    <p className="mt-3 text-xs text-muted">Add original reporting, examples, and useful details where they strengthen the story.</p>
                  </div>
                  {seoAssistant?.related.length ? (
                    <div className="space-y-3">
                      <h3 className="text-sm font-semibold">Related articles you can link</h3>
                      <ul className="space-y-2">
                        {seoAssistant.related.map((article) => (
                          <li key={article.id} className="rounded-lg border border-line p-3 text-xs">
                            <p className="font-medium">{article.title}</p>
                            <p className="mt-1 text-muted">{article.excerpt}</p>
                            <div className="mt-2 flex flex-wrap items-center gap-3">
                              <Link href={`/articles/${article.slug}`} target="_blank" className="text-accent-ink underline">Preview article</Link>
                              <button type="button" className="font-medium text-accent-ink underline disabled:opacity-50" onClick={() => addRelatedArticleLink(article)} disabled={locked}>Add internal link</button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {f.featuredImage?.url && !f.featuredImage.alt.trim() && <p className="text-sm text-amber-700">Add descriptive alt text to the featured image.</p>}
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label className={label} htmlFor="canon">Canonical URL <span className="font-normal text-muted">(optional)</span></label>
                    </div>
                    <input id="canon" type="url" className={input} value={f.canonicalUrl ?? ''} onChange={(e) => set('canonicalUrl', e.target.value)} placeholder="https://original-source.example/article" />
                    <p className="mt-1 text-xs text-muted">Set only when republishing from an external original. Otherwise leave blank.</p>
                  </div>
                </div>
              </details>
            </section>

            <section className={`${card} space-y-4`}>
              <div>
                <h2 className="section-title text-lg font-semibold">AI assistant</h2>
                <p className="mt-1 text-sm text-muted">Get suggestions to review. Nothing is applied to your article unless you choose to edit it.</p>
              </div>
              <div>
                <label className={label} htmlFor="ai-task">What would you like help with?</label>
                <select id="ai-task" className={input} value={aiTask} onChange={(e) => setAiTask(e.target.value as typeof aiTask)}>
                  <option value="headlines">Suggest headlines</option>
                  <option value="outline">Outline from notes</option>
                  <option value="summary">Summarize text</option>
                  <option value="seo">SEO title and description</option>
                  <option value="readability">Readability notes</option>
                </select>
              </div>
              <button type="button" onClick={() => void runAi()} disabled={aiBusy || locked} className={`${btnGhost} w-full`}>
                {aiBusy ? 'Preparing suggestions…' : 'Get suggestions'}
              </button>
              {aiOut && <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-bg p-3 text-sm leading-relaxed">{aiOut}</pre>}
              <p className="text-xs text-muted">Check AI output against your sources before using it.</p>
            </section>
          </fieldset>
        </aside>
      </div>
    </div>
  );
}
