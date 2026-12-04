/**
 * Centralized high-CTR SEO & Schema metadata shared across client SPA and Edge bot pre-renderer.
 * Zero browser/Node dependencies so it runs cleanly in Vite, Deno Edge Functions, and Node tests.
 */

export const SITE_NAME = 'HornyLeaks';
export const SITE_ORIGIN = 'https://hornyleaks.site';
export const DEFAULT_IMAGE = `${SITE_ORIGIN}/icon.png`;

export const DEFAULT_TITLE = 'Free Indian, OnlyFans, Fuck Leaks & Movies | HornyLeaks';
export const DEFAULT_DESCRIPTION =
  'Watch free trending Indian leaks, OnlyFans sex videos, fuck leaks & trending movies without limit. Stream uncensored HD clips free with no sign-up.';
export const DEFAULT_KEYWORDS =
  'trending indian leaks, onlyfans leaks, fuck leaks video, trending movies, desi mms, viral leaks, creator leaks, hardcore sex videos, hornyleaks';
export const FOOTER_SEO_SUMMARY =
  'Watch free trending Indian leaks, OnlyFans creator leaks, uncensored fuck videos, and trending full movies online in HD across mobile and desktop.';

export const BOT_NAV_CATEGORIES = [
  'Trending',
  'Creator Leaks',
  'Hardcore',
  'Amateur',
  'Movies'
];

export const CATEGORY_SEO_MAP = {
  Trending: {
    title: 'Free Trending Viral Sex Videos & Hot Leaks | HornyLeaks',
    description:
      'Watch the hottest trending viral leaks, Indian clips, OnlyFans drops, and top-rated videos free in HD with fast unlimited streaming.',
    keywords: 'trending sex videos, viral leaks, hot clips, most viewed leaks, hd streaming, hornyleaks'
  },
  'Indian Leaks': {
    title: 'Free Trending Indian Leaks & Desi Sex Videos | HornyLeaks',
    description:
      'Watch free trending Indian leaks, viral desi MMS clips, bhabhi & college girl sex videos in HD without limit on HornyLeaks.',
    keywords: 'trending indian leaks, desi mms, indian sex videos, bhabhi leaks, hindi porn, tamil leaks, mallu mms, hornyleaks'
  },
  'Creator Leaks': {
    title: 'Free OnlyFans Leaks & Viral Creator Sex Videos | HornyLeaks',
    description:
      'Watch free OnlyFans leaks, VIP model sextapes, and exclusive creator fuck videos without paywalls or limits in fast HD on HornyLeaks.',
    keywords: 'onlyfans leaks, creator leaks, fansly leaks, vip model sex videos, leaked sextapes, patreon leaks, hornyleaks'
  },
  Hardcore: {
    title: 'Free Fuck Leaks & Uncensored Hardcore Videos | HornyLeaks',
    description:
      'Watch uncensored fuck leaks, rough hardcore sex, creampie, anal, and threesome videos free without limit in HD on HornyLeaks.',
    keywords: 'fuck leaks video, hardcore sex videos, uncensored fuck clips, creampie, anal, threesome, rough sex, hornyleaks'
  },
  Amateur: {
    title: 'Free Amateur Homemade Porn & Real Couple Leaks | HornyLeaks',
    description:
      'Watch real amateur homemade porn, private couple leaks, and uncensored bedroom sex tapes free without limit in fast HD on HornyLeaks.',
    keywords: 'amateur porn, homemade sex videos, couple leaks, real bedroom clips, pov sex, mature amateur, hornyleaks'
  },
  Movies: {
    title: 'Watch 2026 Tamil & Trending Full Movies Online | HornyLeaks',
    description:
      'Stream 2026 Tamil full movies, Kollywood new releases, and trending HD feature films online free with fast mobile & desktop playback on HornyLeaks.',
    keywords:
      'tamil movies 2026, 2026 tamil full movies watch online, kollywood hd movies, trending movies, full movies online free, hd movies stream, hornyleaks'
  }
};

export function getCatalogSeoMeta(category, page = 1) {
  let meta;
  if (category && category !== 'All') {
    const mapped = CATEGORY_SEO_MAP[category];
    meta = mapped || {
      title: `Free ${category} Videos & Viral Leaks | HornyLeaks`,
      description: `Watch free ${category} HD sex videos, viral leaks, and trending streams without limit on HornyLeaks.`,
      keywords: `${String(category).toLowerCase()}, ${DEFAULT_KEYWORDS}`
    };
  } else {
    meta = {
      title: DEFAULT_TITLE,
      description: DEFAULT_DESCRIPTION,
      keywords: DEFAULT_KEYWORDS
    };
  }

  const pageNum = Math.floor(Number(page) || 1);
  if (pageNum > 1) {
    const pagedTitle = meta.title.includes(`| ${SITE_NAME}`)
      ? meta.title.replace(`| ${SITE_NAME}`, `— Page ${pageNum} | ${SITE_NAME}`)
      : `${meta.title} — Page ${pageNum}`;
    return {
      ...meta,
      title: pagedTitle,
      description: `${meta.description} (Page ${pageNum})`
    };
  }

  return meta;
}

export function buildWebsiteJsonLd(origin = SITE_ORIGIN) {
  const cleanOrigin = String(origin || SITE_ORIGIN).replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    alternateName: 'hornyleaks.site',
    url: `${cleanOrigin}/`,
    potentialAction: {
      '@type': 'SearchAction',
      target: `${cleanOrigin}/?search={search_term_string}`,
      'query-input': 'required name=search_term_string'
    }
  };
}
