import React, { useEffect, useState } from 'react';
import { store } from '../services/store';
import { api } from '../services/supabase';

export default function BookmarksDrawer({
  isOpen,
  onClose,
  onSelectVideo,
  onRemoveBookmark,
  onClearAllBookmarks,
  allVideos = [],
  bookmarkIds = null
}) {
  const [hydratedVideos, setHydratedVideos] = useState([]);
  const [isHydrating, setIsHydrating] = useState(false);

  const bookmarkedIds = Array.isArray(bookmarkIds) ? bookmarkIds : store.getBookmarks();

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const knownMap = new Map([
      ...store.getVideos().map((v) => [String(v.id), v]),
      ...(allVideos || []).map((v) => [String(v.id), v])
    ]);
    const immediate = bookmarkedIds.map((id) => knownMap.get(String(id))).filter(Boolean);
    setHydratedVideos(immediate);

    const missingIds = bookmarkedIds.filter((id) => !knownMap.has(String(id)));
    if (missingIds.length === 0) {
      setIsHydrating(false);
      return;
    }

    setIsHydrating(true);
    api
      .getVideosByIds(bookmarkedIds)
      .then((resolved) => {
        if (!active) return;
        const mergedMap = new Map(knownMap);
        (resolved || []).forEach((v) => mergedMap.set(String(v.id), v));
        setHydratedVideos(bookmarkedIds.map((id) => mergedMap.get(String(id))).filter(Boolean));
      })
      .catch((err) => console.warn('Saved streams hydration notice:', err))
      .finally(() => {
        if (active) setIsHydrating(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, bookmarkedIds.join(','), allVideos]);

  if (!isOpen) return null;

  const bookmarkedVideos = hydratedVideos;

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Saved Streams"
    >
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50 dark:bg-black/70 backdrop-blur-sm transition-opacity" onClick={onClose} />

      <div className="fixed inset-y-0 right-0 max-w-full flex pl-10">
        <div className="w-screen max-w-md bg-white/95 dark:bg-obsidian-surface/95 backdrop-blur-2xl border-l border-slate-200 dark:border-white/10 shadow-2xl flex flex-col justify-between">
          {/* Header */}
          <div className="p-5 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-rose-500/10 text-rose-500">
                <i className="ri-bookmark-fill not-italic text-lg"></i>
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Saved Streams</h3>
                <p className="text-xs text-slate-400">{bookmarkedVideos.length} streams stored locally</p>
              </div>
            </div>

            <button
              onClick={onClose}
              aria-label="Close saved streams"
              className="w-11 h-11 flex items-center justify-center text-slate-400 hover:text-slate-800 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              <i className="ri-close-line not-italic text-lg"></i>
            </button>
          </div>

          {/* List Content */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {isHydrating && bookmarkedVideos.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-center p-6 text-slate-400">
                <div className="w-8 h-8 border-[3px] border-rose-500 border-t-transparent rounded-full animate-spin mb-3" />
                <p className="text-xs font-semibold">Loading saved streams...</p>
              </div>
            ) : bookmarkedVideos.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-center p-6 text-slate-400">
                <i className="ri-bookmark-line not-italic text-4xl text-slate-300 dark:text-slate-600 mb-2"></i>
                <p className="font-bold text-sm text-slate-700 dark:text-slate-300">No saved videos yet</p>
                <p className="text-xs text-slate-400 mt-1">
                  Click the bookmark icon on any stream to save it privately on your device.
                </p>
              </div>
            ) : (
              bookmarkedVideos.map((vid) => (
                <div
                  key={vid.id}
                  onClick={() => {
                    onSelectVideo(vid.id, vid);
                    onClose();
                  }}
                  className="flex items-center gap-3 p-2.5 rounded-2xl glass-card cursor-pointer group"
                >
                  <div className="relative w-24 aspect-video rounded-xl overflow-hidden bg-slate-950 shrink-0">
                    <img src={vid.thumbnail_url} alt={vid.title} className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" />
                    <div className="absolute inset-0 bg-black/30 group-hover:bg-black/10 transition-colors flex items-center justify-center">
                      <i className="ri-play-fill not-italic text-white text-lg opacity-0 group-hover:opacity-100 transition-opacity"></i>
                    </div>
                  </div>

                  <div className="flex-1 min-w-0">
                    <h4 className="text-xs font-bold text-slate-800 dark:text-white truncate group-hover:text-rose-500 transition-colors">
                      {vid.title}
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {vid.category} • {vid.duration || 'HD'}
                    </p>
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveBookmark(vid.id);
                    }}
                    className="w-11 h-11 flex items-center justify-center text-slate-400 hover:text-rose-500 transition-colors shrink-0 cursor-pointer"
                    title="Remove from saved"
                    aria-label="Remove from saved"
                  >
                    <i className="ri-delete-bin-line not-italic text-sm"></i>
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Footer */}
          <div className="p-4 border-t border-slate-200 dark:border-white/10 flex items-center justify-between text-[11px] text-slate-400">
            <span>Saved privately on device memory.</span>
            {bookmarkedVideos.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Remove all saved streams?')) {
                    store.clearBookmarks();
                    if (typeof onClearAllBookmarks === 'function') {
                      onClearAllBookmarks();
                    } else if (typeof onRemoveBookmark === 'function') {
                      bookmarkedIds.forEach((id) => onRemoveBookmark(id));
                    }
                  }
                }}
                className="min-h-[36px] px-3 py-1.5 rounded-lg text-rose-500 hover:text-white hover:bg-rose-600 font-bold transition-all cursor-pointer"
              >
                Clear All
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
