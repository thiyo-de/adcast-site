import React, { useState, useEffect, useRef } from 'react';
import Navbar from './components/Navbar';
import AgeModal from './components/AgeModal';
import StickyFooter from './components/StickyFooter';
import PopunderTrigger from './components/PopunderTrigger';
import InterstitialTrigger from './components/InterstitialTrigger';
import DesktopGutterAds from './components/DesktopGutterAds';
import BookmarksDrawer from './components/BookmarksDrawer';
import Home from './pages/Home';
import Watch from './pages/Watch';
import Admin from './pages/Admin';
import DMCA from './pages/DMCA';
import Legal from './pages/Legal';
import { store, AdSettingsReady } from './services/store';
import { api } from './services/supabase';
import { AdBlockProvider } from './services/adBlockContext';
import { ClickAdProvider } from './services/clickAdContext';
import AdBlockNotice from './components/AdBlockNotice';
import { computeCategoryCounts, getAvailableCategories, resolveCatalogSelection } from './constants/categories';
import { FOOTER_SEO_SUMMARY } from './constants/seoCopy';
import { buildCategoryUrl, buildWatchPath, extractVideoIdFromParam, resetDefaultSEO, setStaticRouteSEO } from './utils/seo';

function parseRoute(
  pathname = (typeof window !== 'undefined' ? window.location.pathname : '/'),
  search = (typeof window !== 'undefined' ? window.location.search : '')
) {
  // 1. Direct path /watch/:slugOrId
  if (pathname.startsWith('/watch/')) {
    const rawSegment = pathname.replace('/watch/', '').split('/')[0].trim();
    const id = extractVideoIdFromParam(rawSegment);
    if (id) return { view: 'watch', videoId: id };
  }
  // 2. Query param /watch?id=... or /?video=... or /?v=...
  if (search) {
    try {
      const params = new URLSearchParams(search);
      const qId = params.get('id') || params.get('v') || params.get('video');
      const id = extractVideoIdFromParam(qId);
      if (id && (pathname === '/watch' || pathname === '/' || pathname.startsWith('/watch'))) {
        return { view: 'watch', videoId: id };
      }
    } catch {}
  }
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return { view: 'admin', videoId: null };
  }
  if (pathname === '/dmca' || pathname.startsWith('/dmca/')) {
    let dmcaVideoId = null;
    if (search) {
      try {
        const params = new URLSearchParams(search);
        const rawVideo = params.get('video') || params.get('videoId') || params.get('id') || '';
        dmcaVideoId = extractVideoIdFromParam(rawVideo) || null;
      } catch {}
    }
    return { view: 'dmca', videoId: dmcaVideoId };
  }
  if (pathname === '/terms' || pathname.startsWith('/terms/')) {
    return { view: 'terms', videoId: null };
  }
  if (pathname === '/privacy' || pathname.startsWith('/privacy/')) {
    return { view: 'privacy', videoId: null };
  }
  return { view: 'home', videoId: null };
}

function parseCatalogParams() {
  if (typeof window === 'undefined') return { page: 1, category: 'All', sort: 'newest', search: '' };
  try {
    const params = new URLSearchParams(window.location.search);
    const p = parseInt(params.get('page') || '1', 10);
    const resolved = resolveCatalogSelection(
      params.get('category') || 'All',
      params.get('search') || '',
      params.get('sort') || 'newest'
    );
    return {
      page: Number.isFinite(p) && p >= 1 ? p : 1,
      category: resolved.category,
      sort: resolved.sort,
      search: resolved.search,
    };
  } catch {
    return { page: 1, category: 'All', sort: 'newest', search: '' };
  }
}

export default function App() {
  const [routeState, setRouteState] = useState(() => parseRoute());
  const [adsReady, setAdsReady] = useState(false);
  const currentView = routeState.view;
  const selectedVideoId = routeState.videoId;

  const [initialCatalog] = useState(() => parseCatalogParams());
  const [searchQuery, setSearchQuery] = useState(initialCatalog.search);
  const [debouncedSearch, setDebouncedSearch] = useState(initialCatalog.search);

  // Debounce search queries by 300ms (instant when empty) to prevent query thrashing
  useEffect(() => {
    if (!searchQuery) {
      setDebouncedSearch('');
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const [selectedCategory, setSelectedCategory] = useState(initialCatalog.category);
  const [sortBy, setSortBy] = useState(initialCatalog.sort);
  const [page, setPage] = useState(initialCatalog.page);
  const [videos, setVideos] = useState([]);
  const [pageSize] = useState(20);
  const [totalVideos, setTotalVideos] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingVideos, setIsLoadingVideos] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasInitiallyLoaded, setHasInitiallyLoaded] = useState(false);
  const [categoryCounts, setCategoryCounts] = useState({});
  const [featuredMovies, setFeaturedMovies] = useState([]);
  const [bookmarks, setBookmarks] = useState(store.getBookmarks());
  const [isBookmarksOpen, setIsBookmarksOpen] = useState(false);
  const [isDevMode, setIsDevMode] = useState(store.isDevMode());
  const lastHomeScrollY = useRef(0);
  const contentRef = useRef(null);

  const navigate = (view, videoId = null, replace = false, videoObj = null) => {
    // Preserve scroll offset when leaving home (UX07)
    if (currentView === 'home' && view !== 'home') {
      lastHomeScrollY.current = window.scrollY;
    }

    let path = '/';
    if (view === 'watch' && videoId) {
      const matchedVideo =
        videoObj ||
        videos.find((v) => v.id === videoId) ||
        featuredMovies.find((v) => v.id === videoId) ||
        store.getVideoById(videoId);
      path = matchedVideo ? buildWatchPath(matchedVideo) : `/watch/${encodeURIComponent(videoId)}`;
    } else if (view === 'admin') {
      path = '/admin';
    } else if (view === 'dmca') {
      path = videoId ? `/dmca?video=${encodeURIComponent(videoId)}` : '/dmca';
    } else if (view === 'terms') {
      path = '/terms';
    } else if (view === 'privacy') {
      path = '/privacy';
    }

    // Provider scripts install document-level listeners. Crossing into or out of
    // an ad-free route requires a fresh document, including its history entry.
    const permitsAds = route => route === 'home' || route === 'watch';
    const currentFullPath = `${window.location.pathname}${window.location.search}`;
    if (permitsAds(currentView) !== permitsAds(view) && currentFullPath !== path) {
      if (replace) window.location.replace(path);
      else window.location.assign(path);
      return;
    }

    if (currentFullPath !== path) {
      if (replace) {
        window.history.replaceState({ view, videoId }, '', path);
      } else {
        window.history.pushState({ view, videoId }, '', path);
      }
    }

    setRouteState({ view, videoId });

    // Restore previous scroll position on returning to browse
    if (view === 'home' && lastHomeScrollY.current > 0) {
      setTimeout(() => {
        window.scrollTo({ top: lastHomeScrollY.current, behavior: 'instant' });
      }, 10);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleSearchChange = (query) => {
    setSearchQuery(query);
    if (currentView !== 'home') {
      navigate('home');
    }
  };

  useEffect(() => {
    const handlePopState = () => {
      setRouteState(parseRoute());
      const p = parseCatalogParams();
      setPage(p.page);
      setSelectedCategory(p.category);
      setSortBy(p.sort);
      setSearchQuery(p.search);
      setDebouncedSearch(p.search);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Theme State: Default to dark luxury streaming theme
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem('adcast_theme');
      if (saved === 'dark' || saved === 'light') return saved;
      return 'dark';
    } catch (e) {
      return 'dark';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('adcast_theme', theme);
    } catch (e) {}
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const fetchVideosPage = async (targetPage = 1, append = false) => {
    if (append) {
      setIsLoadingMore(true);
    } else {
      setIsLoadingVideos(true);
    }

    try {
      const res = await api.getVideosPage({
        page: targetPage,
        pageSize,
        category: selectedCategory,
        search: debouncedSearch,
        sort: sortBy
      });

      if (append) {
        setVideos((prev) => [...prev, ...(res.items || [])]);
      } else {
        setVideos(res.items || []);
      }
      setTotalVideos(res.total || 0);
      setHasMore(Boolean(res.hasMore));
      setPage(targetPage);
    } catch (err) {
      console.warn('Failed to fetch paginated videos:', err);
    } finally {
      setIsLoadingVideos(false);
      setIsLoadingMore(false);
      setHasInitiallyLoaded(true);
    }
  };

  const loadCategoryCounts = async () => {
    try {
      const [counts, featured] = await Promise.all([
        api.getCategoryCounts(),
        api.getFeaturedMovies(1)
      ]);
      setCategoryCounts(counts || {});
      setFeaturedMovies(Array.isArray(featured) ? featured : []);
    } catch (err) {
      console.warn('Initial category counts load notice:', err);
    }
  };

  const handlePageChange = (targetPage) => {
    const totalPages = Math.max(1, Math.ceil(totalVideos / pageSize));
    if (targetPage >= 1 && targetPage <= totalPages && targetPage !== page) {
      setPage(targetPage);
      fetchVideosPage(targetPage, false);
      const catalogEl = document.getElementById('catalog-feed');
      if (catalogEl) {
        catalogEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  };

  const isInitialFilterMount = useRef(true);
  useEffect(() => {
    if (isInitialFilterMount.current) {
      isInitialFilterMount.current = false;
      fetchVideosPage(page, false);
      return;
    }
    setPage(1);
    fetchVideosPage(1, false);
  }, [debouncedSearch, selectedCategory, sortBy]);

  useEffect(() => {
    if (typeof window === 'undefined' || currentView !== 'home') return;
    const params = new URLSearchParams();
    if (page > 1) params.set('page', page.toString());
    if (selectedCategory && selectedCategory !== 'All') params.set('category', selectedCategory);
    if (sortBy && sortBy !== 'newest') params.set('sort', sortBy);
    if (debouncedSearch) params.set('search', debouncedSearch);

    const queryString = params.toString();
    const targetUrl = queryString ? `/?${queryString}` : '/';
    const currentUrl = `${window.location.pathname}${window.location.search}`;

    if (currentUrl !== targetUrl) {
      window.history.replaceState({ ...window.history.state, page, selectedCategory, sortBy, searchQuery: debouncedSearch }, '', targetUrl);
    }
    resetDefaultSEO();
  }, [page, selectedCategory, sortBy, debouncedSearch, currentView]);

  useEffect(() => {
    if (currentView === 'admin' || currentView === 'dmca' || currentView === 'terms' || currentView === 'privacy') {
      setStaticRouteSEO(currentView);
    }
  }, [currentView]);

  useEffect(() => {
    loadCategoryCounts();
    let active = true;
    let receivedUpdate = false;
    const unsubscribeAds = api.subscribeToAdSettings(cloudAds => {
      if (active && cloudAds) {
        receivedUpdate = true;
        store.saveAdSettings(cloudAds);
        setAdsReady(true);
      }
    });
    api.getAdSettings().then(cloudAds => {
      if (active && !receivedUpdate && cloudAds) {
        store.saveAdSettings(cloudAds);
        setAdsReady(true);
      }
    }).catch(err => console.warn('Initial cloud ad load notice:', err));
    return () => {
      active = false;
      unsubscribeAds?.();
    };
  }, []);

  const handleSelectVideo = (id, videoObj = null) => {
    navigate('watch', id, false, videoObj);
  };

  const handleNavigateHome = () => {
    lastHomeScrollY.current = 0;
    const filtersUnchanged =
      selectedCategory === 'All' &&
      !debouncedSearch &&
      !searchQuery &&
      sortBy === 'newest';
    const wasNotFirstPage = page !== 1;

    setSelectedCategory('All');
    setSearchQuery('');
    setDebouncedSearch('');
    setSortBy('newest');
    setPage(1);
    navigate('home');

    if (filtersUnchanged && wasNotFirstPage) {
      fetchVideosPage(1, false);
    }
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleBookmarkToggle = (id) => {
    const updated = store.toggleBookmark(id);
    setBookmarks(updated);
  };

  const handleToggleDevMode = () => {
    const nextVal = !isDevMode;
    store.setDevMode(nextVal);
    setIsDevMode(nextVal);
  };

  return (
    <AdSettingsReady.Provider value={adsReady}>
      <AdBlockProvider currentView={currentView} videoId={selectedVideoId}>
      <ClickAdProvider currentView={currentView}>
      <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-obsidian text-slate-900 dark:text-[#F8FAFC] transition-colors duration-300">
        {/* 18+ Age Verification Modal */}
        <AgeModal />

        {/* Ad-Blocker Awareness Notice */}
        <AdBlockNotice />

      {/* Navigation Header with Categories Popover & Theme Toggle */}
      <Navbar
        searchQuery={searchQuery}
        onSearchChange={handleSearchChange}
        onOpenBookmarks={() => setIsBookmarksOpen(true)}
        bookmarkCount={bookmarks.length}
        onNavigateHome={handleNavigateHome}
        isDevMode={isDevMode}
        onToggleDevMode={handleToggleDevMode}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        selectedCategory={selectedCategory}
        onSelectCategory={(catId) => {
          setSelectedCategory(catId);
          setSearchQuery('');
          setDebouncedSearch('');
          if (currentView !== 'home') navigate('home');
        }}
        categoryCounts={categoryCounts}
        currentView={currentView}
      />

      {/* Main Dynamic View */}
      <main ref={contentRef} className={`flex-1 pb-4 sm:pb-6 ${currentView === 'home' || currentView === 'watch' ? 'w-full max-w-7xl mx-auto' : ''}`}>
        {currentView === 'home' && (
          <Home
            videos={videos}
            totalVideos={totalVideos}
            page={page}
            pageSize={pageSize}
            isLoadingVideos={isLoadingVideos}
            hasInitiallyLoaded={hasInitiallyLoaded}
            onPageChange={handlePageChange}
            sortBy={sortBy}
            onSortChange={setSortBy}
            searchQuery={searchQuery}
            onClearSearch={() => setSearchQuery('')}
            onSelectVideo={handleSelectVideo}
            onBookmarkToggle={handleBookmarkToggle}
            isBookmarked={(id) => bookmarks.includes(id)}
            selectedCategory={selectedCategory}
            onSelectCategory={setSelectedCategory}
            featuredMovies={featuredMovies}
          />
        )}

        {currentView === 'watch' && (
          <Watch
            videoId={selectedVideoId}
            allVideos={videos}
            onBack={() => navigate('home')}
            onSelectVideo={handleSelectVideo}
            isBookmarked={(id) => bookmarks.includes(id)}
            onBookmarkToggle={handleBookmarkToggle}
            onOpenDMCA={(vidId) => navigate('dmca', vidId)}
            onTagClick={(tag) => {
              setSelectedCategory('All');
              setSearchQuery(tag);
              navigate('home');
            }}
          />
        )}

        {currentView === 'admin' && (
          <Admin onBack={() => {
            fetchVideosPage(1, false);
            loadCategoryCounts();
            navigate('home');
          }} />
        )}

        {currentView === 'dmca' && (
          <DMCA initialVideoId={selectedVideoId} onBack={() => navigate('home')} />
        )}

        {currentView === 'terms' && (
          <Legal defaultTab="terms" onBack={() => navigate('home')} />
        )}

        {currentView === 'privacy' && (
          <Legal defaultTab="privacy" onBack={() => navigate('home')} />
        )}
      </main>

      {/* Sticky Bottom Mobile Ad Banner, Popunder, and Desktop Interstitial Triggers */}
      {currentView !== 'admin' && (
        <>
          <DesktopGutterAds currentView={currentView} contentRef={contentRef} />
          <StickyFooter currentView={currentView} videoId={selectedVideoId} />
          <PopunderTrigger />
          <InterstitialTrigger currentView={currentView} videoId={selectedVideoId} />
        </>
      )}

      {/* Saved Bookmarks Drawer */}
      <BookmarksDrawer
        isOpen={isBookmarksOpen}
        onClose={() => setIsBookmarksOpen(false)}
        onSelectVideo={handleSelectVideo}
        onRemoveBookmark={handleBookmarkToggle}
        onClearAllBookmarks={() => setBookmarks([])}
        allVideos={videos}
        bookmarkIds={bookmarks}
      />

      {/* Global Footer (Glassmorphic) with responsive clearance for desktop/mobile sticky ads */}
      <footer
        className={`w-full glass-panel border-t pt-8 text-xs text-slate-500 dark:text-slate-400 ${
          currentView === 'home' || currentView === 'watch'
            ? 'adcast-footer-clearance'
            : 'pb-8'
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-5">
          {/* Dynamic Crawlable Categories & SEO Summary */}
          {currentView !== 'admin' && (
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-200/60 dark:border-white/[0.06]">
              <p className="text-[11px] text-slate-400 max-w-xl leading-relaxed">
                {FOOTER_SEO_SUMMARY}
              </p>
              <nav aria-label="Footer Categories" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] font-semibold">
                {getAvailableCategories(categoryCounts)
                  .filter((cat) => cat.id !== 'All' && (categoryCounts[cat.id] || 0) > 0)
                  .map((cat) => {
                    const href = buildCategoryUrl('', cat.id);
                    return (
                      <a
                        key={`footer-cat-${cat.id}`}
                        href={href}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                          e.preventDefault();
                          setSelectedCategory(cat.id);
                          if (currentView !== 'home') navigate('home');
                        }}
                        className="hover:text-rose-500 transition-colors"
                      >
                        {cat.label}
                      </a>
                    );
                  })}
                <a href="/sitemap.xml" className="hover:text-rose-500 transition-colors">
                  Sitemap
                </a>
              </nav>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div>
              <a
                href="/"
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  handleNavigateHome();
                }}
                className="inline-flex items-center gap-1.5 text-sm font-extrabold text-slate-900 dark:text-white hover:opacity-90 transition-opacity"
              >
                Horny<span className="text-rose-500">Leaks</span>
              </a>
              <p className="text-[11px] text-slate-400 mt-1">
                Curated public video media index. No files hosted on local servers.
              </p>
            </div>

            {/* Crawlable Legal Links */}
            <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
              <a
                href="/dmca"
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  navigate('dmca');
                }}
                className="hover:text-rose-500 transition-colors flex items-center gap-1"
              >
                <i className="ri-shield-check-fill not-italic text-rose-500 text-sm"></i>
                DMCA Removal
              </a>
              <span>•</span>
              <a
                href="/terms"
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  navigate('terms');
                }}
                className="hover:text-slate-900 dark:hover:text-white transition-colors"
              >
                Terms of Service
              </a>
              <span>•</span>
              <a
                href="/privacy"
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  navigate('privacy');
                }}
                className="hover:text-slate-900 dark:hover:text-white transition-colors"
              >
                Privacy Policy
              </a>
            </div>

            <div className="text-[11px] text-slate-400">
              © 2026 HornyLeaks Media. 18+ Strictly Enforced.
            </div>
          </div>
        </div>
      </footer>
    </div>
      </ClickAdProvider>
      </AdBlockProvider>
    </AdSettingsReady.Provider>
  );
}
