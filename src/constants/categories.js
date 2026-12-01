export const CORE_CATEGORIES = [
  { id: 'All', label: 'All Videos', icon: 'ri-apps-2-line', color: 'text-rose-500' },
  { id: 'Trending', label: 'Trending', icon: 'ri-fire-fill', color: 'text-rose-500' },
  { id: 'Movies', label: 'Movies', icon: 'ri-film-fill', color: 'text-rose-400' },
  { id: 'Indian Leaks', label: 'Indian Leaks', icon: 'ri-flag-fill', color: 'text-amber-400' },
  { id: 'Creator Leaks', label: 'Creator Leaks', icon: 'ri-shield-star-fill', color: 'text-rose-400' },
  { id: 'Amateur', label: 'Amateur', icon: 'ri-camera-lens-fill', color: 'text-rose-400' },
  { id: 'Hardcore', label: 'Hardcore', icon: 'ri-flashlight-fill', color: 'text-rose-400' },
];

export const ADMIN_CATEGORY_OPTIONS = CORE_CATEGORIES
  .filter((cat) => cat.id !== 'All')
  .map((cat) => ({
    value: cat.id,
    label: cat.label,
    icon: cat.icon,
    color: cat.color
  }));

export const CATEGORY_TAG_MAP = {
  'Movies': ['movie', 'movies', 'cinema', 'film', 'aot', 'dulquer', 'tamil movie', 'kollywood'],
  'Indian Leaks': ['desi', 'indian', 'mms', 'bhabhi', 'pakistani', 'mallu', 'tamil', 'hindi', 'bengali', 'punjabi'],
  'Creator Leaks': ['onlyfans', 'fansly', 'leak', 'vip', 'stripper', 'patreon', 'model', 'featured', 'cosplay', 'asian', 'japanese', 'korean', 'chinese', 'oriental'],
  'Amateur': ['amateur', 'homemade', 'couple', 'bedroom', 'ex-girlfriend', 'ex!', 'pov', 'first-person', 'gopro', 'milf', 'mature', 'stepmom', 'mom'],
  'Hardcore': ['threesome', 'creampie', 'bbc', 'bdsm', 'facial', 'asshole', 'cum', 'anal', 'rough', 'action'],
  'Trending': ['viral', 'popular', 'top-rated'],
};

const GENERIC_FILLER_TAGS = new Set(['leak', 'leaks', 'hot', 'video', 'videos', 'porno', 'gratis', 'hd', 'stream', 'vip', 'all videos']);

/**
 * Normalize catalog selection while preserving all synced categories directly.
 */
export function resolveCatalogSelection(rawCategory = 'All', rawSearch = '', rawSort = 'newest') {
  const cat = String(rawCategory || 'All').trim();
  const lower = cat.toLowerCase();

  if (!cat || lower === 'all' || lower === 'all videos' || lower === 'all streams') {
    return { category: 'All', search: rawSearch, sort: rawSort || 'newest' };
  }

  return { category: cat, search: rawSearch, sort: rawSort || 'newest' };
}

/**
 * Return the synced category label directly for video cards, with keyword fallback.
 */
export function getCardTopicLabel(video) {
  if (!video) return 'Stream';
  if (video.category && !['All', 'All Videos', 'General'].includes(video.category)) {
    return video.category;
  }
  const tags = Array.isArray(video.tags) ? video.tags : [];
  for (const rawTag of tags) {
    const clean = String(rawTag || '').trim();
    if (!clean || clean.length > 22) continue;
    if (GENERIC_FILLER_TAGS.has(clean.toLowerCase())) continue;
    return clean;
  }
  return 'HD Stream';
}

/**
 * Count actual synced DB categories accurately (All = non-Movie feed count; excludes 0-count fake guesses).
 */
export function computeCategoryCounts(videos = []) {
  const list = Array.isArray(videos) ? videos : [];
  const counts = {
    All: list.filter((v) => v?.category !== 'Movies').length
  };

  for (const v of list) {
    const cat = typeof v?.category === 'string' ? v.category.trim() : '';
    if (!cat || cat === 'All') continue;
    counts[cat] = (counts[cat] || 0) + 1;
  }

  return counts;
}

/**
 * Return All Videos plus every live synced category (canonical + dynamic DB categories) with count > 0.
 */
export function getAvailableCategories(categoryCounts = {}) {
  const counts = categoryCounts || {};
  const list = [CORE_CATEGORIES[0]];
  const existingIds = new Set(['All']);

  for (const cat of CORE_CATEGORIES) {
    if (cat.id === 'All') continue;
    if ((counts[cat.id] || 0) > 0) {
      list.push(cat);
      existingIds.add(cat.id);
    }
  }

  Object.keys(counts).forEach((catId) => {
    if (!existingIds.has(catId) && catId !== 'All' && (counts[catId] || 0) > 0) {
      list.push({
        id: catId,
        label: catId,
        icon: 'ri-folder-video-line',
        color: 'text-rose-400'
      });
    }
  });

  return list;
}
