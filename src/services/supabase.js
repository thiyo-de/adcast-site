import { createClient } from '@supabase/supabase-js';
import { store, isPlaceholderAdCode, isValidAffiliateCampaign, isExternalRedirectVideo } from './store.js';
import {
  computeCategoryCounts,
  resolveCatalogSelection
} from '../constants/categories.js';
import { extractVideoIdFromParam } from '../utils/seo.js';

const FRESH_MIX_WINDOW_HOURS = 48;
const FRESH_MIX_MIN_POOL = 24;
const FRESH_MIX_FETCH_CAP = 120;

function toTimestampMs(iso) {
  const ms = iso ? Date.parse(iso) : 0;
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Interleave uploads across distinct video sources strictly within the newest time window (default 48h)
 * so Page 1 stays fresh AND source-diverse without pulling week-old category fillers forward.
 */
export function mixFreshSourceWindow(videos = [], options = {}) {
  const {
    windowHours = FRESH_MIX_WINDOW_HOURS,
    minFreshMix = FRESH_MIX_MIN_POOL,
    nowMs = Date.now()
  } = options;

  if (!Array.isArray(videos) || videos.length <= 1) {
    return Array.isArray(videos) ? [...videos] : [];
  }

  const chronological = [...videos].sort((a, b) => toTimestampMs(b?.created_at) - toTimestampMs(a?.created_at));
  const cutoffMs = nowMs - Math.max(1, windowHours) * 60 * 60 * 1000;

  let freshCount = 0;
  while (freshCount < chronological.length && toTimestampMs(chronological[freshCount]?.created_at) >= cutoffMs) {
    freshCount++;
  }
  if (freshCount < Math.min(minFreshMix, chronological.length)) {
    freshCount = Math.min(minFreshMix, chronological.length);
  }

  const freshSlice = chronological.slice(0, freshCount);
  const olderSlice = chronological.slice(freshCount);

  const sourceBuckets = new Map();
  for (const item of freshSlice) {
    const key = item?.source_id || item?.source_name || item?.category || '__default__';
    if (!sourceBuckets.has(key)) sourceBuckets.set(key, []);
    sourceBuckets.get(key).push(item);
  }

  const orderedBuckets = Array.from(sourceBuckets.values());
  const mixedFresh = [];
  const maxBucketLen = orderedBuckets.reduce((max, bucket) => Math.max(max, bucket.length), 0);

  for (let round = 0; round < maxBucketLen; round++) {
    for (const bucket of orderedBuckets) {
      if (bucket[round]) {
        mixedFresh.push(bucket[round]);
      }
    }
  }

  return [...mixedFresh, ...olderSlice];
}

function buildSearchFilterTerms(rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return [];
  const clean = q.replace(/[%(),{}"']/g, '').trim();
  return clean ? [clean] : [];
}

const DEFAULT_SUPABASE_URL = 'https://hrvlgnnetoexdbaaebfo.supabase.co';
const DEFAULT_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhydmxnbm5ldG9leGRiYWFlYmZvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ0NzMyMTMsImV4cCI6MjExMDA0OTIxM30.ZtBow6MB1bE4eusuSAjuHredn3FaL6y4dkoWnkK3zhM';
const STORAGE_KEY_ANON = 'adcast_supabase_anon_key';
const STORAGE_KEY_URL = 'adcast_supabase_url';

export const getSupabaseConfig = () => {
  const env = (typeof import.meta !== 'undefined' && import.meta && import.meta.env) ? import.meta.env : {};
  const url = localStorage.getItem(STORAGE_KEY_URL) || env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const anonKey = localStorage.getItem(STORAGE_KEY_ANON) || env.VITE_SUPABASE_ANON_KEY || DEFAULT_ANON_KEY;
  return { url, anonKey, isConfigured: Boolean(anonKey && anonKey.length > 20) };
};

export const saveSupabaseConfig = (url, anonKey) => {
  localStorage.setItem(STORAGE_KEY_URL, url || DEFAULT_SUPABASE_URL);
  localStorage.setItem(STORAGE_KEY_ANON, anonKey || '');
  clientInstance = null;
};

let clientInstance = null;

export const getSupabaseClient = () => {
  const { url, anonKey, isConfigured } = getSupabaseConfig();
  if (!isConfigured) return null;
  if (!clientInstance) {
    clientInstance = createClient(url, anonKey);
  }
  return clientInstance;
};

// Supabase Authentication Service (C01)
export const auth = {
  async getSession() {
    const supabase = getSupabaseClient();
    if (!supabase) return null;
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) return null;
      return data?.session || null;
    } catch {
      return null;
    }
  },

  async getUser() {
    const supabase = getSupabaseClient();
    if (!supabase) return null;
    try {
      const { data, error } = await supabase.auth.getUser();
      if (error) return null;
      return data?.user || null;
    } catch {
      return null;
    }
  },

  async signIn(email, password) {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error('Supabase client is not configured.');
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    });
    if (error) throw error;
    return data;
  },

  async signOut() {
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.warn('Supabase sign out error:', err);
      }
    }
    store.adminLogout();
  },

  onAuthStateChange(callback) {
    const supabase = getSupabaseClient();
    if (!supabase) return { unsubscribe: () => {} };
    const { data: { subscription } } = supabase.auth.onAuthStateChange(callback);
    return subscription;
  }
};

// Unified Data Access API
async function fetchAllActiveVideoRows(supabase, columns = '*', { orderByCreated = false } = {}) {
  const PAGE_SIZE = 1000;
  const MAX_ROWS = 25000;
  const rows = [];

  for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
    let query = supabase
      .from('videos')
      .select(columns)
      .or('is_active.eq.true,is_active.is.null')
      .or('publication_state.eq.published,publication_state.is.null');

    if (orderByCreated) {
      query = query.order('created_at', { ascending: false });
    }
    if (typeof query.range === 'function') {
      query = query.range(offset, offset + PAGE_SIZE - 1);
    }

    const { data, error } = await query;
    if (error) {
      throw error;
    }
    if (!Array.isArray(data) || data.length === 0) break;
    rows.push(...data);
    if (typeof query.range !== 'function' || data.length < PAGE_SIZE) break;
  }

  return rows;
}

export const api = {
  async getVideos() {
    const supabase = getSupabaseClient();
    if (!supabase) return store.getVideos();

    try {
      // Cloud database is authoritative: empty table returns [] without reviving SEED_VIDEOS
      return await fetchAllActiveVideoRows(supabase, '*', { orderByCreated: true });
    } catch (err) {
      console.warn('Supabase fetch failed, using local store:', err);
      return store.getVideos();
    }
  },

  async getFeaturedMovies(limit = 4) {
    const safeLimit = Math.max(1, Math.min(12, Number(limit) || 4));
    const localFeatured = () =>
      (store.getVideos() || [])
        .filter((v) => v && v.category === 'Movies' && v.is_featured && v.is_active !== false)
        .slice(0, safeLimit);

    const supabase = getSupabaseClient();
    if (!supabase) return localFeatured();

    try {
      const { data, error } = await supabase
        .from('videos')
        .select('*')
        .eq('category', 'Movies')
        .eq('is_featured', true)
        .or('is_active.eq.true,is_active.is.null')
        .or('publication_state.eq.published,publication_state.is.null')
        .order('created_at', { ascending: false })
        .limit(safeLimit);

      if (error || !Array.isArray(data)) {
        return localFeatured();
      }
      return data;
    } catch {
      return localFeatured();
    }
  },

  async getVideosPage({ page = 1, pageSize = 20, category = 'All', search = '', sort = 'newest' } = {}) {
    const resolved = resolveCatalogSelection(category, search, sort);
    const activeCategory = resolved.category;
    const activeSearch = (resolved.search || '').trim();
    const activeSort = resolved.sort || 'newest';

    const supabase = getSupabaseClient();
    if (!supabase) {
      return this.getLocalVideosPage({ page, pageSize, category: activeCategory, search: activeSearch, sort: activeSort });
    }

    try {
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;
      const isDefaultAllFeed = (!activeCategory || activeCategory === 'All') && !activeSearch && activeSort === 'newest';
      const hideMoviesOnHomeFeed = (!activeCategory || activeCategory === 'All') && !activeSearch;
      const shouldMixFreshWindow = isDefaultAllFeed && to < FRESH_MIX_FETCH_CAP;

      let query = supabase
        .from('videos')
        .select('*', { count: 'exact' })
        .or('is_active.eq.true,is_active.is.null')
        .or('publication_state.eq.published,publication_state.is.null')
        .range(shouldMixFreshWindow ? 0 : from, shouldMixFreshWindow ? FRESH_MIX_FETCH_CAP - 1 : to);

      if (activeCategory && activeCategory !== 'All') {
        query = query.eq('category', activeCategory);
      } else if (hideMoviesOnHomeFeed) {
        query = query.neq('category', 'Movies');
      }

      if (activeSearch) {
        const terms = buildSearchFilterTerms(activeSearch);
        const orClauses = [];
        for (const term of terms) {
          orClauses.push(`title.ilike.%${term}%`, `category.ilike.%${term}%`);
          if (!/\s/.test(term) && /^[a-z0-9_-]+$/i.test(term)) {
            orClauses.push(`tags.cs.{${term}}`);
          }
        }
        if (orClauses.length > 0) {
          query = query.or(orClauses.join(','));
        }
      }

      if (isDefaultAllFeed) {
        query = query.order('created_at', { ascending: false });
      } else {
        switch (activeSort) {
          case 'views':
          case 'trending':
            query = query.order('views', { ascending: false });
            break;
          case 'top_rated':
            query = query.order('rating', { ascending: false });
            break;
          case 'newest':
          default:
            query = query.order('created_at', { ascending: false });
            break;
        }
      }

      const { data, count, error } = await query;
      if (error) {
        console.warn('Supabase getVideosPage failed, falling back to local store:', error);
        return this.getLocalVideosPage({ page, pageSize, category: activeCategory, search: activeSearch, sort: activeSort });
      }

      const rawRows = Array.isArray(data) ? data : [];
      const items = shouldMixFreshWindow ? mixFreshSourceWindow(rawRows).slice(from, to + 1) : rawRows;
      const total = typeof count === 'number' ? count : rawRows.length;
      return {
        items,
        total,
        page,
        pageSize,
        hasMore: total > to + 1
      };
    } catch (err) {
      console.warn('Supabase getVideosPage error, falling back to local store:', err);
      return this.getLocalVideosPage({ page, pageSize, category: activeCategory, search: activeSearch, sort: activeSort });
    }
  },

  getLocalVideosPage({ page = 1, pageSize = 20, category = 'All', search = '', sort = 'newest' } = {}) {
    const resolved = resolveCatalogSelection(category, search, sort);
    const activeCategory = resolved.category;
    const activeSearch = (resolved.search || '').trim().toLowerCase();
    const activeSort = resolved.sort || 'newest';

    let pool = store.getVideos() || [];
    if (activeCategory && activeCategory !== 'All') {
      pool = pool.filter((v) => v.category === activeCategory);
    } else if (!activeSearch) {
      pool = pool.filter((v) => v.category !== 'Movies');
    }

    if (activeSearch) {
      const terms = buildSearchFilterTerms(activeSearch);
      pool = pool.filter((v) => {
        const titleLower = (v.title || '').toLowerCase();
        const catLower = (v.category || '').toLowerCase();
        const tagsLower = Array.isArray(v.tags) ? v.tags.map((t) => String(t).toLowerCase()) : [];
        return terms.some(
          (term) => titleLower.includes(term) || catLower.includes(term) || tagsLower.some((t) => t.includes(term))
        );
      });
    }

    const isDefaultAllFeed = (!activeCategory || activeCategory === 'All') && !activeSearch && activeSort === 'newest';
    if (isDefaultAllFeed && pool.length > 0) {
      pool = mixFreshSourceWindow(pool);
    } else {
      switch (activeSort) {
        case 'views':
        case 'trending':
          pool.sort((a, b) => (b.views || 0) - (a.views || 0));
          break;
        case 'top_rated':
          pool.sort((a, b) => (b.rating || 0) - (a.rating || 0));
          break;
        case 'newest':
        default:
          pool.sort((a, b) => toTimestampMs(b.created_at) - toTimestampMs(a.created_at));
          break;
      }
    }

    const total = pool.length;
    const from = (page - 1) * pageSize;
    const items = pool.slice(from, from + pageSize);
    return {
      items,
      total,
      page,
      pageSize,
      hasMore: total > from + pageSize
    };
  },

  async getRelatedVideos(contextOrCategory, excludeId = null, limit = 12, options = {}) {
    const contextObj = contextOrCategory && typeof contextOrCategory === 'object' ? contextOrCategory : null;
    const activeCategory = contextObj ? contextObj.category : contextOrCategory;
    const mode = options?.mode || 'smart';
    const rawTags = contextObj?.tags || options?.tags || [];
    const cleanTags = Array.from(
      new Set(
        (Array.isArray(rawTags) ? rawTags : [])
          .map((t) => String(t || '').trim().toLowerCase())
          .filter((t) => t && !['leak', 'leaks', 'hot', 'video', 'porno', 'gratis'].includes(t))
      )
    ).slice(0, 6);

    const isExternalPromo = Boolean(contextObj && isExternalRedirectVideo(contextObj));
    const effectiveCategory = isExternalPromo ? 'Trending' : activeCategory;
    const isMoviesContext = !isExternalPromo && effectiveCategory === 'Movies';
    const supabase = getSupabaseClient();
    if (!supabase) {
      const pool = store.getVideos() || [];
      if (contextObj) {
        return store.getRelatedVideos(contextObj, mode, limit, pool);
      }
      return pool
        .filter((v) => (!excludeId || v.id !== excludeId) && (isMoviesContext ? v.category === 'Movies' : v.category !== 'Movies'))
        .slice(0, limit);
    }

    try {
      const buildBase = () => {
        let q = supabase
          .from('videos')
          .select('*')
          .or('is_active.eq.true,is_active.is.null')
          .or('publication_state.eq.published,publication_state.is.null');
        q = isMoviesContext ? q.eq('category', 'Movies') : q.neq('category', 'Movies');
        if (excludeId) q = q.neq('id', excludeId);
        return q;
      };

      const fillRemaining = async (initial = [], orderCol = 'views') => {
        const items = Array.isArray(initial) ? [...initial] : [];
        if (items.length < limit) {
          const { data: fill } = await buildBase().order(orderCol, { ascending: false }).limit(limit);
          const seen = new Set(items.map((v) => v.id));
          for (const row of fill || []) {
            if (!seen.has(row.id)) {
              items.push(row);
              seen.add(row.id);
              if (items.length >= limit) break;
            }
          }
        }
        return items;
      };

      if (mode === 'newest') {
        const q = isExternalPromo ? buildBase().eq('category', 'Trending') : buildBase();
        const { data } = await q.order('created_at', { ascending: false }).limit(limit);
        const items = isExternalPromo ? await fillRemaining(data, 'created_at') : (data || []);
        if (items.length > 0) return items;
      } else if (mode === 'views') {
        const q = isExternalPromo ? buildBase().eq('category', 'Trending') : buildBase();
        const { data } = await q.order('views', { ascending: false }).limit(limit);
        const items = isExternalPromo ? await fillRemaining(data, 'views') : (data || []);
        if (items.length > 0) return items;
      } else if ((mode === 'category' || isExternalPromo) && effectiveCategory && effectiveCategory !== 'All') {
        const { data: catMatches } = await buildBase()
          .eq('category', effectiveCategory)
          .order('created_at', { ascending: false })
          .limit(limit);

        const items = await fillRemaining(catMatches, 'views');
        if (items.length > 0) return items;
      } else if (!isMoviesContext && cleanTags.length > 0 && (mode === 'tags' || mode === 'smart')) {
        const { data: tagMatches } = await buildBase()
          .overlaps('tags', cleanTags)
          .order('created_at', { ascending: false })
          .limit(limit);

        const items = await fillRemaining(tagMatches, 'views');
        if (items.length > 0) return items;
      } else {
        const { data } = await buildBase().order('views', { ascending: false }).limit(limit);
        if (data && data.length > 0) return data;
      }

      const pool = store.getVideos() || [];
      return contextObj
        ? store.getRelatedVideos(contextObj, mode, limit, pool)
        : pool.filter((v) => (!excludeId || v.id !== excludeId) && (isMoviesContext ? v.category === 'Movies' : v.category !== 'Movies')).slice(0, limit);
    } catch {
      const pool = store.getVideos() || [];
      return contextObj
        ? store.getRelatedVideos(contextObj, mode, limit, pool)
        : pool.filter((v) => (!excludeId || v.id !== excludeId) && (isMoviesContext ? v.category === 'Movies' : v.category !== 'Movies')).slice(0, limit);
    }
  },

  async getCategoryCounts() {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return computeCategoryCounts(store.getVideos());
    }

    try {
      const data = await fetchAllActiveVideoRows(supabase, 'category');
      return computeCategoryCounts(data);
    } catch {
      return computeCategoryCounts(store.getVideos());
    }
  },

  async getVideoById(id) {
    const supabase = getSupabaseClient();
    if (!supabase) return store.getVideoById(id);

    try {
      const { data, error } = await supabase
        .from('videos')
        .select('*')
        .eq('id', id)
        .single();

      if (error || !data) return store.getVideoById(id);
      return data;
    } catch (err) {
      return store.getVideoById(id);
    }
  },

  async addVideo(videoData) {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase.from('videos').insert([videoData]).select();
      if (error) {
        console.error('Supabase video insert error:', error);
        throw error;
      }
      if (data && data[0]) {
        store.addVideo(data[0]);
        return data[0];
      }
    }
    return store.addVideo(videoData);
  },

  async updateVideo(id, fields) {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase.from('videos').update(fields).eq('id', id).select();
      if (error) {
        console.error('Supabase video update error:', error);
        throw error;
      }
      if (data && data[0]) {
        store.updateVideo(id, fields);
        return data[0];
      }
    }
    return store.updateVideo(id, fields);
  },

  async deleteVideo(id) {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { error } = await supabase.rpc('hard_delete_and_suppress_video', {
        p_video_id: id,
        p_reason: 'admin_deleted'
      });
      if (error) {
        console.error('Supabase video delete error:', error);
        throw error;
      }
    }
    return store.deleteVideo(id);
  },

  async getDeadVideos() {
    const supabase = getSupabaseClient();
    if (!supabase) return [];
    try {
      const { data, error } = await supabase
        .from('videos')
        .select('*')
        .in('health_state', ['dead', 'quarantined', 'suspect', 'unknown'])
        .or('publication_state.neq.rejected,publication_state.is.null')
        .order('created_at', { ascending: false });
      if (error) {
        console.error('Error fetching dead videos:', error);
        return [];
      }
      return data || [];
    } catch (err) {
      console.error('Exception fetching dead videos:', err);
      return [];
    }
  },

  async quarantineVideo(id, reason = 'admin_manual_quarantine') {
    const supabase = getSupabaseClient();
    if (!supabase) return { ok: false, error: 'Supabase not configured' };
    try {
      const { error } = await supabase
        .from('videos')
        .update({
          is_active: false,
          health_state: 'quarantined',
          dead_reason: reason,
          last_health_check_at: new Date().toISOString()
        })
        .eq('id', id);
      if (error) {
        console.error('Error quarantining video:', error);
        return { ok: false, error: error.message };
      }
      return { ok: true };
    } catch (err) {
      console.error('Error quarantining video:', err);
      return { ok: false, error: err.message };
    }
  },

  async reportBrokenStream(video, reason = 'user_report_broken_playback') {
    if (!video?.id) return { ok: false };
    const session = await auth.getSession();
    const email = session?.user?.email;
    const isAdmin = email === 'admin@hornyleaks.site' || session?.user?.app_metadata?.role === 'admin';

    if (isAdmin) {
      return await this.quarantineVideo(video.id, reason);
    }

    const supabase = getSupabaseClient();
    if (!supabase) return { ok: false };
    try {
      const { error } = await supabase.from('takedown_requests').insert([{
        video_url: video.embed_url || `${typeof window !== 'undefined' ? window.location.origin : ''}/watch/${video.id}`,
        claimant_name: 'Viewer Broken Stream Report',
        claimant_email: 'viewer-report@hornyleaks.site',
        notes: `[${reason}] ${video.title || 'Untitled'} (ID: ${video.id})`,
        status: 'pending'
      }]);
      return { ok: !error, error: error?.message };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  },

  async restoreVideo(id) {
    const supabase = getSupabaseClient();
    if (!supabase) return true;
    const { error } = await supabase
      .from('videos')
      .update({
        is_active: true,
        health_state: 'healthy',
        dead_reason: null,
        first_failed_at: null
      })
      .eq('id', id);
    if (error) {
      console.error('Error restoring video:', error);
      throw error;
    }
    return true;
  },

  async getVideosByIds(ids = []) {
    const cleanIds = Array.from(new Set((Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean)));
    if (cleanIds.length === 0) return [];

    const localMap = new Map(store.getVideos().map((v) => [String(v.id), v]));
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('videos')
          .select('*')
          .in('id', cleanIds)
          .or('is_active.eq.true,is_active.is.null')
          .or('publication_state.eq.published,publication_state.is.null');
        if (!error && Array.isArray(data)) {
          data.forEach((row) => localMap.set(String(row.id), row));
        }
      } catch (err) {
        console.warn('Error hydrating saved videos by IDs:', err);
      }
    }

    return cleanIds.map((id) => localMap.get(id)).filter(Boolean);
  },

  async toggleVideoLike(videoId, currentlyLiked = false, fallbackLikes = 0) {
    const localRes = store.toggleLike(videoId, fallbackLikes);
    const supabase = getSupabaseClient();
    if (supabase && videoId) {
      try {
        const delta = currentlyLiked ? -1 : 1;
        const { data, error } = await supabase.rpc('increment_video_likes', {
          p_video_id: videoId,
          p_delta: delta
        });
        if (!error && typeof data === 'number') {
          return { ...localRes, totalLikes: data };
        }
      } catch (err) {
        console.warn('Cloud like persistence notice:', err);
      }
    }
    return localRes;
  },

  async getPendingVideos() {
    const supabase = getSupabaseClient();
    if (!supabase) return [];
    try {
      const { data, error } = await supabase
        .from('videos')
        .select('*')
        .eq('publication_state', 'pending')
        .order('created_at', { ascending: false });
      return data || [];
    } catch (err) {
      console.error('Error fetching pending videos:', err);
      return [];
    }
  },

  async approveVideo(id) {
    const supabase = getSupabaseClient();
    if (!supabase) return true;
    const { error: rpcError } = await supabase.rpc('approve_video', { p_video_id: id });
    if (rpcError) {
      const { error: updError } = await supabase.from('videos').update({ publication_state: 'published' }).eq('id', id);
      if (updError) throw updError;
    }
    return true;
  },

  async rejectVideo(id) {
    const supabase = getSupabaseClient();
    if (!supabase) return true;
    const { error: rpcError } = await supabase.rpc('reject_video', { p_video_id: id });
    if (rpcError) {
      const { error: updError } = await supabase.from('videos').update({ publication_state: 'rejected', is_active: false }).eq('id', id);
      if (updError) throw updError;
    }
    return true;
  },

  async hardDeleteAllDeadVideos() {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase.rpc('hard_delete_and_suppress_dead_videos', {
        p_reason: 'bulk_purged_quarantine'
      });
      if (error) {
        console.error('Error purging dead videos:', error);
        throw error;
      }
      return data;
    }
  },

  async getAdSettings() {
    const supabase = getSupabaseClient();
    if (!supabase) return store.getAdSettings();

    try {
      const { data, error } = await supabase.from('ad_settings').select('*');
      if (error || !data || data.length === 0) return store.getAdSettings();

      const mapped = { ...store.getAdSettings() };
      data.forEach(item => {
        if (item.slot_id === 'affiliate_fallbacks') {
          try {
            const parsed = typeof item.code === 'string' ? JSON.parse(item.code) : item.code;
            if (parsed && typeof parsed === 'object') {
              mapped.affiliate_fallbacks = {
                ...mapped.affiliate_fallbacks,
                ...parsed,
                vpn: isValidAffiliateCampaign(parsed.vpn) ? parsed.vpn : mapped.affiliate_fallbacks?.vpn,
                dating: isValidAffiliateCampaign(parsed.dating) ? parsed.dating : mapped.affiliate_fallbacks?.dating,
                gaming: isValidAffiliateCampaign(parsed.gaming) ? parsed.gaming : mapped.affiliate_fallbacks?.gaming
              };
            }
          } catch (e) {}
          return;
        }

        const existing = mapped[item.slot_id] || {};
        let code = item.code;
        // Targeted migration: Repair historical typo in top banner class if present in DB
        if (item.slot_id === 'slot_top_banner' && code && code.includes('class="eas6a9788e2"')) {
          code = code.replace('class="eas6a9788e2"', 'class="eas6a97888e2"');
        }

        // Targeted migration: Upgrade legacy adConfig popunder to verified ad_idzone tag
        if (item.slot_id === 'slot_popunder' && code && (code.includes('adConfig') || code.includes('1440'))) {
          code = existing.code;
        }

        // Inoculate against placeholder poisoning: If remote code is a placeholder, retain existing working code
        if (isPlaceholderAdCode(code) && existing.code && !isPlaceholderAdCode(existing.code)) {
          code = existing.code;
        }

        mapped[item.slot_id] = {
          ...existing,
          id: item.slot_id,
          name: item.name || existing.name,
          network: item.network || existing.network,
          dimensions: item.dimensions || existing.dimensions,
          code: code,
          adTitle: item.ad_title || existing.adTitle,
          format: item.format || existing.format,
          targetUrl: item.target_url || existing.targetUrl,
          vastUrl: item.vast_url || existing.vastUrl,
          frequencyHours: item.frequency_hours !== undefined ? item.frequency_hours : existing.frequencyHours,
          frequencyMinutes: item.frequency_minutes ?? existing.frequencyMinutes ?? (item.slot_id === 'slot_video_preroll' ? 0 : undefined),
          isActive: item.is_active !== false
        };
      });

      return mapped;
    } catch (err) {
      console.warn('Failed to fetch cloud ad settings, falling back to local store:', err);
      return store.getAdSettings();
    }
  },

  async updateAdSlot(slotId, fields) {
    const fullSlot = { ...store.getAdSettings()[slotId], ...fields, id: slotId };
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const payload = {
          slot_id: slotId,
          name: fullSlot.name || slotId,
          network: fullSlot.network || 'Custom',
          dimensions: fullSlot.dimensions || 'Custom',
          code: fullSlot.code !== undefined ? fullSlot.code : null,
          ad_title: fullSlot.adTitle || null,
          format: fullSlot.format || 'banner',
          target_url: fullSlot.targetUrl || null,
          vast_url: fullSlot.vastUrl || null,
          frequency_hours: fullSlot.frequencyHours !== undefined ? fullSlot.frequencyHours : 1,
          frequency_minutes: fullSlot.frequencyMinutes !== undefined ? fullSlot.frequencyMinutes : (fullSlot.id === 'slot_video_preroll' ? 0 : null),
          is_active: fullSlot.isActive !== false,
          updated_at: new Date().toISOString()
        };

        const { error } = await supabase.from('ad_settings').upsert(payload);
        if (error) {
          console.error('Supabase updateAdSlot error:', error.message);
          throw error;
        }
      } catch (err) {
        console.error('Error updating cloud ad slot:', err);
        throw err;
      }
    }
    return store.updateAdSlot(slotId, fullSlot);
  },

  async updateAffiliateFallbacks(fields) {
    const current = store.getAdSettings();
    const updated = {
      ...current,
      affiliate_fallbacks: {
        ...current.affiliate_fallbacks,
        ...fields
      }
    };
    store.saveAdSettings(updated);

    const supabase = getSupabaseClient();
    if (supabase) {
      const { error } = await supabase.from('ad_settings').upsert({
        slot_id: 'affiliate_fallbacks',
        name: 'Affiliate Fallback Campaigns',
        network: 'Direct / Internal',
        dimensions: 'Flexible',
        format: 'affiliate',
        code: JSON.stringify(updated.affiliate_fallbacks),
        is_active: updated.affiliate_fallbacks.isEnabled !== false,
        updated_at: new Date().toISOString()
      });
      if (error) {
        console.error('Failed to sync affiliate fallbacks to Supabase:', error);
        throw error;
      }
    }
    return updated;
  },

  subscribeToAdSettings(callback) {
    const supabase = getSupabaseClient();
    if (!supabase) return () => {};

    try {
      const channel = supabase
        .channel('public:ad_settings')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'ad_settings' },
          async () => {
            const latest = await api.getAdSettings();
            if (typeof callback === 'function') {
              callback(latest);
            }
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    } catch (err) {
      console.warn('Realtime ad settings subscription error:', err);
      return () => {};
    }
  },

  async submitTakedown(req) {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { error } = await supabase.from('takedown_requests').insert([req]);
      if (error) {
        console.error('Supabase submit takedown error:', error);
        throw new Error(error.message || 'Unable to submit takedown request.');
      }
    }
    return store.submitDMCARequest(req);
  },

  async getDMCARequests() {
    const supabase = getSupabaseClient();
    if (!supabase) return store.getDMCARequests();
    try {
      const { data, error } = await supabase
        .from('takedown_requests')
        .select('*')
        .order('created_at', { ascending: false });
      if (error || !data) return store.getDMCARequests();
      return data;
    } catch (err) {
      console.warn('Failed to fetch cloud takedowns, using local store:', err);
      return store.getDMCARequests();
    }
  },

  async resolveDMCARequest(id, action = 'takedown_and_suppress') {
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data: req, error: fetchReqErr } = await supabase
          .from('takedown_requests')
          .select('*')
          .eq('id', id)
          .single();

        if (fetchReqErr) throw fetchReqErr;

        if (req && req.video_url && action === 'takedown_and_suppress') {
          const rawUrl = req.video_url.trim();

          let videoToTakedown = null;
          const { data: exactMatch } = await supabase
            .from('videos')
            .select('id, embed_url')
            .eq('embed_url', rawUrl)
            .maybeSingle();

          if (exactMatch) {
            videoToTakedown = exactMatch;
          } else {
            let candidateId = '';
            try {
              const parsed = new URL(rawUrl, 'https://hornyleaks.site');
              if (parsed.pathname.startsWith('/watch/')) {
                candidateId = extractVideoIdFromParam(parsed.pathname.replace('/watch/', '').split('/')[0]);
              } else {
                candidateId = extractVideoIdFromParam(parsed.searchParams.get('id') || parsed.searchParams.get('v') || parsed.searchParams.get('video') || '');
              }
            } catch {}
            if (!candidateId) {
              const uuidMatch = rawUrl.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
              if (uuidMatch) candidateId = uuidMatch[0];
            }
            if (candidateId) {
              const { data: idMatch } = await supabase
                .from('videos')
                .select('id, embed_url')
                .eq('id', candidateId)
                .maybeSingle();
              if (idMatch) videoToTakedown = idMatch;
            }
          }

          if (videoToTakedown) {
            const { error: deactivateErr } = await supabase
              .from('videos')
              .update({ publication_state: 'rejected', is_active: false })
              .eq('id', videoToTakedown.id);
            if (deactivateErr) throw deactivateErr;

            const { error: suppressErr } = await supabase
              .from('suppressed_videos')
              .upsert({
                embed_url: videoToTakedown.embed_url,
                reason: 'dmca_takedown',
                suppressed_by: 'admin_dmca_resolution'
              }, { onConflict: 'embed_url' });
            if (suppressErr) throw suppressErr;
          } else if (rawUrl.startsWith('http')) {
            const { error: suppressUrlErr } = await supabase
              .from('suppressed_videos')
              .upsert({
                embed_url: rawUrl,
                reason: 'dmca_takedown',
                suppressed_by: 'admin_dmca_resolution'
              }, { onConflict: 'embed_url' });
            if (suppressUrlErr) throw suppressUrlErr;
          }
        }

        const { error } = await supabase
          .from('takedown_requests')
          .update({ status: 'resolved' })
          .eq('id', id);

        if (error) throw error;
      } catch (err) {
        console.error('Error resolving DMCA request:', err);
        throw err;
      }
    }
    store.resolveDMCARequest(id);
  },

  // Crawler Sources Management
  async getCrawlerSources() {
    const supabase = getSupabaseClient();
    if (!supabase) return [];
    try {
      const { data, error } = await supabase
        .from('crawler_sources')
        .select('*')
        .order('created_at', { ascending: true });
      return data || [];
    } catch (err) {
      console.warn('Failed to fetch crawler sources:', err);
      return [];
    }
  },

  async addCrawlerSource(sourceData) {
    const supabase = getSupabaseClient();
    if (!supabase) return null;
    try {
      const typeVal = sourceData.type || sourceData.source_type || 'json_api';
      const { data, error } = await supabase
        .from('crawler_sources')
        .insert([{
          name: sourceData.name,
          url: sourceData.url,
          type: typeVal,
          category: sourceData.category || 'Trending',
          video_limit: parseInt(sourceData.video_limit, 10) || 15,
          is_enabled: sourceData.is_enabled !== false,
          auto_approve: sourceData.auto_approve !== false
        }])
        .select();
      if (error) {
        console.error('Failed to add crawler source:', error);
        throw error;
      }
      const created = data ? data[0] : null;
      if (created && created.id) {
        try {
          await supabase
            .from('source_schedules')
            .upsert({
              source_id: created.id,
              timezone: 'Asia/Calcutta',
              cron_expression: '0 */4 * * *',
              is_active: true
            }, { onConflict: 'source_id' });
        } catch (schedErr) {
          console.warn('Initial schedule setup notice:', schedErr);
        }
      }
      return created;
    } catch (err) {
      console.error('Failed to add crawler source:', err);
      throw err;
    }
  },

  async updateCrawlerSource(id, fields) {
    const supabase = getSupabaseClient();
    if (!supabase) return null;
    try {
      const updateData = { ...fields };
      if (updateData.source_type && !updateData.type) {
        updateData.type = updateData.source_type;
        delete updateData.source_type;
      }
      const { data, error } = await supabase
        .from('crawler_sources')
        .update(updateData)
        .eq('id', id)
        .select();
      if (error) {
        console.error('Failed to update crawler source:', error);
        throw error;
      }
      return data ? data[0] : null;
    } catch (err) {
      console.error('Failed to update crawler source:', err);
      throw err;
    }
  },

  async deleteCrawlerSource(id) {
    const supabase = getSupabaseClient();
    if (!supabase) return false;
    try {
      const { error } = await supabase.from('crawler_sources').delete().eq('id', id);
      if (error) {
        console.error('Failed to delete crawler source:', error);
        throw error;
      }
      return true;
    } catch (err) {
      console.error('Failed to delete crawler source:', err);
      throw err;
    }
  },

  async triggerSync(source = null) {
    const session = await auth.getSession();
    const token = session?.access_token;
    const webhookUrl = import.meta.env.VITE_SYNC_WEBHOOK_URL || '/.netlify/functions/trigger-sync';

    try {
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          source_id: source?.id || null,
          source_name: source?.name || null,
          source_url: source?.url || null
        })
      });

      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          status: 'unauthorized',
          message: 'Admin authorization required. Please sign in with an authorized administrator account.'
        };
      }

      if (response.status === 404 || response.status === 501) {
        return {
          ok: false,
          status: 'unconfigured',
          message: 'Serverless crawler webhook trigger is unconfigured on this host.'
        };
      }

      const result = await response.json().catch(() => ({}));
      if (response.ok && result.ok) {
        return {
          ok: true,
          status: 'dispatched',
          jobId: result.jobId || result.run_id || null,
          message: result.message || 'Crawler sync job successfully dispatched.'
        };
      }

      return {
        ok: false,
        status: result.status || 'error',
        message: result.message || `Server responded with HTTP ${response.status}`
      };
    } catch (err) {
      return {
        ok: false,
        status: 'unconfigured',
        message: 'No active serverless trigger endpoint detected.'
      };
    }
  },

  async discoverSource(targetUrl) {
    const session = await auth.getSession();
    const token = session?.access_token;
    const discoverUrl = '/.netlify/functions/discover-source';

    try {
      const response = await fetch(discoverUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ targetUrl })
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        return { ok: false, message: err.message || `Probing failed with status ${response.status}` };
      }

      return await response.json();
    } catch (err) {
      return {
        ok: false,
        message: 'Could not contact discovery service. Check serverless functions or specify type manually.'
      };
    }
  },

  async getSyncStatus({ correlationId = '', runId = '', includeLogs = true } = {}) {
    const session = await auth.getSession();
    const token = session?.access_token;
    const params = new URLSearchParams();
    if (correlationId) params.set('correlation_id', correlationId);
    if (runId) params.set('run_id', String(runId));
    params.set('include_logs', String(Boolean(includeLogs)));

    try {
      const response = await fetch(`/.netlify/functions/sync-status?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: {
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        }
      });

      const result = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          status: 'unauthorized',
          message: result.message || 'Admin authorization required to view live sync logs.'
        };
      }
      if (response.status === 404 || response.status === 501) {
        return {
          ok: false,
          status: 'unconfigured',
          message: result.message || 'Serverless sync-status endpoint is unconfigured on this host.'
        };
      }
      if (!response.ok) {
        return {
          ok: false,
          status: 'error',
          message: result.message || `GitHub sync status check failed (HTTP ${response.status})`
        };
      }

      return result;
    } catch (err) {
      return {
        ok: false,
        status: 'error',
        message: err.message || 'Failed to contact sync-status endpoint.'
      };
    }
  },

  async getRecentSyncedVideos({ sinceIso, limit = 15 } = {}) {
    const supabase = getSupabaseClient();
    if (!supabase || !sinceIso) return [];

    try {
      const { data, error } = await supabase
        .from('videos')
        .select('id, title, category, source_id, embed_url, created_at, health_state')
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error || !Array.isArray(data)) return [];
      return data;
    } catch {
      return [];
    }
  }
};
