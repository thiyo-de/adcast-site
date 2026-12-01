import React, { useState, useEffect, useRef } from 'react';
import {
  store,
  parseToEmbedUrl,
  getThumbnailForUrl,
  parseDurationToSeconds,
  formatDuration,
  isDirectVideoUrl,
  needsStreamResolution,
  resolveStreamUrl
} from '../services/store';
import { api, auth, getSupabaseClient } from '../services/supabase';
import { ADMIN_CATEGORY_OPTIONS } from '../constants/categories';
import CustomSelect from '../components/CustomSelect';
import Pagination from '../components/Pagination';

const ADAPTER_TYPE_OPTIONS = [
  { value: 'json_api', label: 'JSON API (Fastest)', icon: 'ri-code-s-slash-line' },
  { value: 'mrss_feed', label: 'MRSS / RSS Feed (Standard)', icon: 'ri-rss-line' },
  { value: 'hornyleak', label: 'HornyLeak Platform', icon: 'ri-shield-flash-line' },
  { value: 'criollasx', label: 'CriollasX Platform', icon: 'ri-vip-crown-line' },
  { value: 'html_scrape', label: 'HTML Web Crawler', icon: 'ri-spider-line' },
];

const CATEGORY_OPTIONS = ADMIN_CATEGORY_OPTIONS;

const QUALITY_OPTIONS = [
  { value: '4K UHD', label: '4K UHD', icon: 'ri-hd-line', badge: 'Ultra HD' },
  { value: '1080p 60FPS', label: '1080p 60FPS', icon: 'ri-film-line', badge: '60fps' },
  { value: '1080p', label: '1080p Full HD', icon: 'ri-film-line' },
  { value: '720p HD', label: '720p HD', icon: 'ri-video-line' },
];

const PREROLL_FREQUENCY_OPTIONS = [
  { value: 0, label: 'Every Video (0 min cooldown — Max Revenue)', icon: 'ri-flashlight-fill' },
  { value: 2, label: 'Every 2 Minutes', icon: 'ri-time-line' },
  { value: 5, label: 'Every 5 Minutes', icon: 'ri-time-line' },
  { value: 10, label: 'Every 10 Minutes', icon: 'ri-time-line' },
];

export default function Admin({ onBack }) {
  const [user, setUser] = useState(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authErrorMsg, setAuthErrorMsg] = useState(null);
  const [authSuccessMsg, setAuthSuccessMsg] = useState(null);
  const [activeTab, setActiveTab] = useState('videos');
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);

  // Catalog Pagination & Search State
  const [catalogPage, setCatalogPage] = useState(1);
  const [catalogPageSize, setCatalogPageSize] = useState(10);
  const [catalogSearch, setCatalogSearch] = useState('');

  // Video Management State
  const [videos, setVideos] = useState([]);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingVideo, setEditingVideo] = useState(null);
  const [videoForm, setVideoForm] = useState({
    title: '',
    embed_url: '',
    thumbnail_url: '',
    duration: '10:00',
    category: 'Trending',
    quality: '1080p',
    rating: 98,
    tags: 'trending, viral',
    is_featured: false
  });

  // Ad Settings State
  const [adSettings, setAdSettings] = useState(store.getAdSettings());
  const [savedSlotId, setSavedSlotId] = useState(null);

  // DMCA State
  const [dmcaList, setDmcaList] = useState([]);

  // Dead Streams (Quarantine) State
  const [deadVideos, setDeadVideos] = useState([]);
  const [deadFilter, setDeadFilter] = useState('all');
  const [isPurging, setIsPurging] = useState(false);
  const [isPurgePreviewOpen, setIsPurgePreviewOpen] = useState(false);
  const [purgeScope, setPurgeScope] = useState('shown');
  const [purgeProgress, setPurgeProgress] = useState({ done: 0, total: 0 });
  const [isCheckingDeadHealth, setIsCheckingDeadHealth] = useState(false);
  const [deadHealthNotice, setDeadHealthNotice] = useState(null);
  const [previewVideo, setPreviewVideo] = useState(null);
  const [previewMediaUrl, setPreviewMediaUrl] = useState('');
  const [isPreviewResolving, setIsPreviewResolving] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const [previewCopied, setPreviewCopied] = useState(false);

  // Review Queue (Moderation) State
  const [pendingVideos, setPendingVideos] = useState([]);

  // Crawler & Engine State
  const [crawlerSources, setCrawlerSources] = useState([]);
  const [sourceForm, setSourceForm] = useState({
    name: '',
    url: '',
    category: 'Trending',
    video_limit: 15,
    type: 'json_api',
    auto_approve: true
  });
  const [editingSourceId, setEditingSourceId] = useState(null);
  const [isSyncingEngine, setIsSyncingEngine] = useState(false);
  const [syncStatus, setSyncStatus] = useState(null);
  const [syncTerminal, setSyncTerminal] = useState(null);
  const syncPollTimerRef = useRef(null);
  const syncPollMetaRef = useRef({
    correlationId: '',
    runId: '',
    startedAt: '',
    startedMs: 0,
    targetName: '',
    active: false
  });
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoveryResult, setDiscoveryResult] = useState(null);

  const stopSyncPolling = () => {
    syncPollMetaRef.current.active = false;
    if (syncPollTimerRef.current) {
      clearInterval(syncPollTimerRef.current);
      syncPollTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => stopSyncPolling();
  }, []);

  useEffect(() => {
    let mounted = true;

    // Purge any lingering third-party ad elements or floating badges from DOM when in Admin
    try {
      const adElements = document.querySelectorAll(
        '[data-adcast-popunder], [class*="eas-"], [id*="eas-"], ins.eas6, div[class*="slot_sticky_footer"]'
      );
      adElements.forEach((el) => el.remove());

      const bodyChildren = Array.from(document.body.children);
      bodyChildren.forEach((child) => {
        if (child.id !== 'root' && !child.hasAttribute('data-react-modal')) {
          const style = window.getComputedStyle(child);
          if (style.position === 'fixed' || child.tagName === 'IFRAME' || child.tagName === 'INS') {
            child.remove();
          }
        }
      });
    } catch (e) {
      console.warn('Ad cleanup notice:', e);
    }

    // Check active Supabase Auth session on mount
    auth.getSession().then((session) => {
      if (!mounted) return;
      if (session?.user && (session.user.email === 'admin@hornyleaks.site' || session.user.app_metadata?.role === 'admin')) {
        setUser(session.user);
        store.setAdminLoggedIn(true);
        setIsLoggedIn(true);
      } else {
        setUser(null);
        store.setAdminLoggedIn(false);
        setIsLoggedIn(false);
      }
    });

    const subscription = auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      if (session?.user && (session.user.email === 'admin@hornyleaks.site' || session.user.app_metadata?.role === 'admin')) {
        setUser(session.user);
        store.setAdminLoggedIn(true);
        setIsLoggedIn(true);
      } else {
        setUser(null);
        store.setAdminLoggedIn(false);
        setIsLoggedIn(false);
      }
    });

    return () => {
      mounted = false;
      if (subscription?.unsubscribe) subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (isLoggedIn) {
      loadData();
    }
  }, [isLoggedIn]);

  const loadData = async () => {
    const vList = await api.getVideos();
    setVideos(vList);
    const deadList = await api.getDeadVideos();
    setDeadVideos(deadList);
    const pendingList = await api.getPendingVideos();
    setPendingVideos(pendingList);
    const ads = await api.getAdSettings();
    setAdSettings(ads);
    const dmcas = await api.getDMCARequests();
    setDmcaList(dmcas);
    const sources = await api.getCrawlerSources();
    setCrawlerSources(sources);
  };

  const handleApproveVideo = async (id) => {
    await api.approveVideo(id);
    loadData();
  };

  const handleRejectVideo = async (id) => {
    await api.rejectVideo(id);
    loadData();
  };

  const handleBatchApproveAll = async () => {
    if (window.confirm(`Approve all ${pendingVideos.length} pending video(s) for public publication?`)) {
      for (const v of pendingVideos) {
        await api.approveVideo(v.id);
      }
      loadData();
    }
  };

  const handleDiscoverUrl = async () => {
    if (!sourceForm.url || !sourceForm.url.trim()) return;
    setIsDiscovering(true);
    setDiscoveryResult(null);
    try {
      const res = await api.discoverSource(sourceForm.url);
      setDiscoveryResult(res);
      if (res.ok) {
        let detectedName = sourceForm.name;
        if (!detectedName || detectedName.trim() === '') {
          try {
            detectedName = new URL(res.recommendedUrl || sourceForm.url).hostname.replace('www.', '');
            detectedName = detectedName.charAt(0).toUpperCase() + detectedName.slice(1);
          } catch (e) {}
        }
        setSourceForm((prev) => ({
          ...prev,
          name: detectedName,
          url: res.recommendedUrl || prev.url,
          type: res.detectedType || prev.type || 'json_api'
        }));
      }
    } catch (err) {
      setDiscoveryResult({ ok: false, message: err.message });
    } finally {
      setIsDiscovering(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthErrorMsg(null);
    setAuthSuccessMsg(null);
    setAuthLoading(true);

    try {
      if (!passwordInput || !passwordInput.trim()) {
        throw new Error('Please enter the administrator password.');
      }

      // Supabase Cloud Authentication is the strict, blocking gate
      const supaRes = await auth.signIn('admin@hornyleaks.site', passwordInput.trim());
      if (!supaRes?.user) {
        throw new Error('Authentication failed: Cloud session could not be established.');
      }

      setUser(supaRes.user);
      store.setAdminLoggedIn(true);
      setIsLoggedIn(true);
      setAuthSuccessMsg('Authenticated as verified administrator.');
    } catch (err) {
      store.setAdminLoggedIn(false);
      setIsLoggedIn(false);
      setUser(null);
      setAuthErrorMsg(err.message || 'Authentication failed. Please verify your administrator password.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await auth.signOut();
    } catch (e) {}
    store.setAdminLoggedIn(false);
    setUser(null);
    setIsLoggedIn(false);
  };

  // Video Actions
  const handleSaveVideo = async (e) => {
    e.preventDefault();
    const tagArray = videoForm.tags.split(',').map((t) => t.trim()).filter(Boolean);
    const durSec = parseDurationToSeconds(videoForm.duration);
    const formattedDur = formatDuration(durSec);
    const payload = {
      title: videoForm.title,
      embed_url: videoForm.embed_url,
      thumbnail_url: videoForm.thumbnail_url,
      duration: formattedDur,
      duration_seconds: durSec,
      category: videoForm.category,
      quality: videoForm.quality || '4K UHD',
      rating: parseInt(videoForm.rating, 10) || 98,
      tags: tagArray,
      is_featured: videoForm.is_featured
    };

    try {
      if (editingVideo) {
        await api.updateVideo(editingVideo.id, payload);
      } else {
        await api.addVideo(payload);
      }

      setIsAddModalOpen(false);
      setEditingVideo(null);
      setVideoForm({
        title: '',
        embed_url: '',
        thumbnail_url: '',
        duration: '10:00',
        category: 'Trending',
        quality: '4K UHD',
        rating: 98,
        tags: 'trending, viral',
        is_featured: false
      });
      await loadData();
    } catch (err) {
      alert(`Failed to save video: ${err.message || 'Database mutation rejected.'}`);
    }
  };

  const handleDeleteVideo = async (id) => {
    if (window.confirm('Are you sure you want to delete this video?')) {
      try {
        await api.deleteVideo(id);
        await loadData();
      } catch (err) {
        alert(`Failed to delete video: ${err.message || 'Database mutation rejected.'}`);
      }
    }
  };

  useEffect(() => {
    let mounted = true;
    if (!previewVideo) {
      setPreviewMediaUrl('');
      setIsPreviewResolving(false);
      setPreviewError(false);
      setPreviewCopied(false);
      return () => {
        mounted = false;
      };
    }

    const raw = previewVideo.stream_url || previewVideo.embed_url || '';
    const fallbackUrl = parseToEmbedUrl(raw);
    setPreviewError(false);
    setPreviewCopied(false);
    setPreviewMediaUrl(fallbackUrl);

    if (needsStreamResolution(raw)) {
      setIsPreviewResolving(true);
      resolveStreamUrl(raw)
        .then((resolved) => {
          if (mounted && resolved) {
            setPreviewMediaUrl(resolved);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (mounted) setIsPreviewResolving(false);
        });
    } else {
      setIsPreviewResolving(false);
    }

    return () => {
      mounted = false;
    };
  }, [previewVideo]);

  const handleRestoreVideo = async (id) => {
    await api.restoreVideo(id);
    if (previewVideo?.id === id) setPreviewVideo(null);
    loadData();
  };

  const handleQuarantineDeadVideo = async (id) => {
    const res = await api.quarantineVideo(id, 'admin_manual_quarantine');
    if (res && res.ok === false) {
      alert(`Failed to quarantine video: ${res.error || 'Database mutation rejected.'}`);
      return;
    }
    if (previewVideo?.id === id) setPreviewVideo(null);
    loadData();
  };

  const handleHardDeleteVideo = async (id) => {
    if (window.confirm('Permanently delete this dead stream from the database? This cannot be undone.')) {
      await api.deleteVideo(id);
      if (previewVideo?.id === id) setPreviewVideo(null);
      loadData();
    }
  };

  const runSyncStatusPoll = async (forceRefresh = false) => {
    const meta = syncPollMetaRef.current;
    if (!meta.active && !forceRefresh) return;

    if (!forceRefresh && meta.startedMs && Date.now() - meta.startedMs > 8 * 60 * 1000) {
      stopSyncPolling();
      setSyncTerminal((prev) =>
        prev
          ? {
              ...prev,
              polling: false,
              error: 'Live polling paused after 8 minutes. Click "Refresh Logs" to fetch the latest status.'
            }
          : prev
      );
      return;
    }

    const statusRes = await api.getSyncStatus({
      correlationId: meta.correlationId,
      runId: meta.runId,
      includeLogs: true
    });

    if (!meta.startedAt && statusRes?.run?.createdAt) {
      syncPollMetaRef.current.startedAt = statusRes.run.createdAt;
    }

    const sinceIso = syncPollMetaRef.current.startedAt;
    const liveVideos = sinceIso ? await api.getRecentSyncedVideos({ sinceIso }) : [];

    if (!statusRes?.ok) {
      const fatal = statusRes?.status === 'unconfigured' || statusRes?.status === 'unauthorized';
      if (fatal) {
        stopSyncPolling();
      }
      setSyncTerminal((prev) =>
        prev
          ? {
              ...prev,
              polling: fatal ? false : prev.polling,
              error: statusRes?.message || 'Unable to fetch GitHub Actions status.',
              liveVideos: liveVideos.length > 0 ? liveVideos : prev.liveVideos || [],
              lastUpdatedAt: new Date().toISOString()
            }
          : prev
      );
      return;
    }

    if (statusRes.run?.id) {
      syncPollMetaRef.current.runId = String(statusRes.run.id);
    }

    const isCompleted = statusRes.run?.status === 'completed';
    if (isCompleted) {
      stopSyncPolling();
      loadData();
    }

    setSyncTerminal((prev) => ({
      ...(prev || {}),
      correlationId: meta.correlationId || statusRes.correlationId || '',
      targetName: meta.targetName || prev?.targetName || statusRes.run?.name || 'Latest Sync Run',
      startedAt: sinceIso || statusRes.run?.createdAt || new Date().toISOString(),
      runId: statusRes.run?.id ? String(statusRes.run.id) : meta.runId || '',
      runNumber: statusRes.run?.runNumber || prev?.runNumber || null,
      runName: statusRes.run?.name || prev?.runName || '',
      htmlUrl: statusRes.run?.htmlUrl || prev?.htmlUrl || '',
      status: statusRes.matched ? statusRes.run?.status : 'waiting_for_runner',
      conclusion: statusRes.run?.conclusion || null,
      steps: Array.isArray(statusRes.steps) ? statusRes.steps : [],
      logs: statusRes.logsAvailable && statusRes.logs ? statusRes.logs : prev?.logs || '',
      logsAvailable: Boolean(statusRes.logsAvailable),
      liveVideos: liveVideos.length > 0 ? liveVideos : prev?.liveVideos || [],
      error: null,
      lastUpdatedAt: new Date().toISOString(),
      polling: !isCompleted && syncPollMetaRef.current.active
    }));
  };

  const startSyncTerminalTracking = ({ correlationId = '', runId = '', targetName = 'All Active Sources' } = {}) => {
    stopSyncPolling();
    const nowIso = new Date().toISOString();
    syncPollMetaRef.current = {
      correlationId,
      runId: runId ? String(runId) : '',
      startedAt: nowIso,
      startedMs: Date.now(),
      targetName,
      active: true
    };

    setSyncTerminal({
      correlationId,
      targetName,
      startedAt: nowIso,
      runId: runId ? String(runId) : '',
      runNumber: null,
      runName: '',
      htmlUrl: '',
      status: correlationId ? 'waiting_for_runner' : 'loading',
      conclusion: null,
      steps: [],
      logs: '',
      logsAvailable: false,
      liveVideos: [],
      error: null,
      lastUpdatedAt: nowIso,
      polling: true
    });

    setTimeout(() => {
      runSyncStatusPoll(false);
    }, 1500);

    syncPollTimerRef.current = setInterval(() => {
      runSyncStatusPoll(false);
    }, 3000);
  };

  const handleInspectLatestRun = async () => {
    stopSyncPolling();
    const nowIso = new Date().toISOString();
    syncPollMetaRef.current = {
      correlationId: '',
      runId: '',
      startedAt: '',
      startedMs: Date.now(),
      targetName: 'Latest GitHub Actions Run',
      active: true
    };
    setSyncTerminal({
      correlationId: '',
      targetName: 'Latest GitHub Actions Run',
      startedAt: nowIso,
      runId: '',
      runNumber: null,
      runName: '',
      htmlUrl: '',
      status: 'loading',
      conclusion: null,
      steps: [],
      logs: '',
      logsAvailable: false,
      liveVideos: [],
      error: null,
      lastUpdatedAt: nowIso,
      polling: true
    });

    await runSyncStatusPoll(true);
    if (syncPollMetaRef.current.active) {
      syncPollTimerRef.current = setInterval(() => {
        runSyncStatusPoll(false);
      }, 3000);
    }
  };

  const handleTriggerDeadHealthCheck = async () => {
    setIsCheckingDeadHealth(true);
    setDeadHealthNotice(null);
    try {
      const res = await api.triggerSync({ id: '__health_only__', name: 'Full Stream Health Audit' });
      if (res.ok) {
        if (res.jobId) {
          startSyncTerminalTracking({
            correlationId: res.jobId,
            targetName: 'Full Stream Health Audit'
          });
        }
        setDeadHealthNotice({
          type: 'success',
          message: 'Full stream health audit dispatched! Working streams in Dead Streams will auto-restore automatically as checks complete.'
        });
      } else {
        setDeadHealthNotice({
          type: 'info',
          message: res.message || 'Serverless trigger unconfigured. GitHub Actions automatically runs health check & auto-restore every 30 minutes.'
        });
      }
    } catch (err) {
      setDeadHealthNotice({ type: 'error', message: err.message });
    } finally {
      setIsCheckingDeadHealth(false);
    }
  };

  const getDeadTabList = () => {
    const quarantined = deadVideos.filter(
      (v) => v.health_state === 'quarantined' || v.health_state === 'dead' || v.is_active === false
    );
    const suspect = deadVideos.filter((v) => v.health_state === 'suspect' && v.is_active !== false);
    const unknown = deadVideos.filter((v) => v.health_state === 'unknown' && v.is_active !== false);
    if (deadFilter === 'quarantined') return quarantined;
    if (deadFilter === 'suspect') return suspect;
    if (deadFilter === 'unknown') return unknown;
    return deadVideos;
  };

  const handlePurgeAllDeadVideos = async () => {
    const targets =
      purgeScope === 'quarantined'
        ? deadVideos.filter((v) => v.health_state === 'quarantined' || v.health_state === 'dead' || v.is_active === false)
        : getDeadTabList();

    if (targets.length === 0) {
      setIsPurgePreviewOpen(false);
      return;
    }

    try {
      setIsPurging(true);
      setPurgeProgress({ done: 0, total: targets.length });

      const allTargetsAreQuarantined = targets.every(
        (v) => v.is_active === false && (v.health_state === 'quarantined' || v.health_state === 'dead')
      );

      let deletedCount = 0;
      if (purgeScope === 'quarantined' && allTargetsAreQuarantined) {
        const purgedCount = await api.hardDeleteAllDeadVideos();
        deletedCount = purgedCount ?? targets.length;
      } else {
        for (let i = 0; i < targets.length; i++) {
          await api.deleteVideo(targets[i].id);
          deletedCount++;
          setPurgeProgress({ done: i + 1, total: targets.length });
        }
      }

      setIsPurgePreviewOpen(false);
      setPreviewVideo(null);
      await loadData();
      alert(`Successfully hard-deleted and suppressed ${deletedCount} stream(s).`);
    } catch (err) {
      alert(`Failed to delete dead streams: ${err.message || 'Database mutation rejected.'}`);
    } finally {
      setIsPurging(false);
      setPurgeProgress({ done: 0, total: 0 });
    }
  };

  // Crawler Sources Handlers
  const handleSaveSource = async (e) => {
    e.preventDefault();
    if (!sourceForm.name || !sourceForm.url) return;

    try {
      if (editingSourceId) {
        await api.updateCrawlerSource(editingSourceId, {
          name: sourceForm.name,
          url: sourceForm.url,
          category: sourceForm.category,
          video_limit: parseInt(sourceForm.video_limit, 10) || 15,
          type: sourceForm.type || 'json_api',
          auto_approve: sourceForm.auto_approve !== false
        });
        setEditingSourceId(null);
      } else {
        await api.addCrawlerSource({
          name: sourceForm.name,
          url: sourceForm.url,
          category: sourceForm.category,
          video_limit: parseInt(sourceForm.video_limit, 10) || 15,
          type: sourceForm.type || 'json_api',
          auto_approve: sourceForm.auto_approve !== false,
          is_enabled: true
        });
      }

      setSourceForm({ name: '', url: '', category: 'Trending', video_limit: 15, type: 'json_api', auto_approve: true });
      setDiscoveryResult(null);
      loadData();
    } catch (err) {
      alert(`Failed to save crawler source: ${err.message || 'Database mutation rejected.'}`);
    }
  };

  const handleEditSource = (s) => {
    setEditingSourceId(s.id);
    setSourceForm({
      name: s.name,
      url: s.url,
      category: s.category || 'Trending',
      video_limit: s.video_limit || 15,
      type: s.type || s.source_type || 'json_api',
      auto_approve: s.auto_approve !== false
    });
  };

  const handleToggleSource = async (source) => {
    try {
      await api.updateCrawlerSource(source.id, { is_enabled: !source.is_enabled });
      loadData();
    } catch (err) {
      alert(`Failed to update crawler source: ${err.message || 'Database mutation rejected.'}`);
    }
  };

  const handleDeleteSource = async (id) => {
    if (window.confirm('Remove this video target source?')) {
      try {
        await api.deleteCrawlerSource(id);
        loadData();
      } catch (err) {
        alert(`Failed to delete crawler source: ${err.message || 'Database mutation rejected.'}`);
      }
    }
  };

  const handleTriggerSync = async (source = null) => {
    setIsSyncingEngine(true);
    setSyncStatus({
      type: 'loading',
      message: source ? `Contacting sync trigger service for "${source.name}"...` : 'Contacting sync trigger service for all active sources...'
    });

    try {
      const res = await api.triggerSync(source);
      setIsSyncingEngine(false);

      if (res.ok) {
        setSyncStatus({
          type: 'success',
          jobId: res.jobId,
          message: res.message || 'Workflow dispatched to GitHub Actions runner queue.'
        });
        if (res.jobId) {
          startSyncTerminalTracking({
            correlationId: res.jobId,
            targetName: source ? source.name : 'All Active Sources'
          });
        }
        loadData();
      } else if (res.status === 'unconfigured') {
        setSyncStatus({
          type: 'unconfigured',
          message: res.message || 'Serverless trigger endpoint is unconfigured on this host.'
        });
      } else if (res.status === 'unauthorized') {
        setSyncStatus({
          type: 'unauthorized',
          message: res.message || 'Administrator session required to dispatch crawler jobs.'
        });
      } else {
        setSyncStatus({
          type: 'error',
          message: res.message || 'Failed to dispatch crawler sync job.'
        });
      }
    } catch (err) {
      setIsSyncingEngine(false);
      setSyncStatus({
        type: 'error',
        message: err.message || 'Unexpected network error dispatching sync.'
      });
    }
  };

  const handleEditClick = (v) => {
    setEditingVideo(v);
    setVideoForm({
      title: v.title,
      embed_url: v.embed_url,
      thumbnail_url: v.thumbnail_url,
      duration: v.duration || '10:00',
      category: v.category || 'Trending',
      quality: v.quality || '4K UHD',
      rating: v.rating || 98,
      tags: Array.isArray(v.tags) ? v.tags.join(', ') : '',
      is_featured: v.is_featured || false
    });
    setIsAddModalOpen(true);
  };

  // Ad Slot Updates (C06: Shared, Persistent, Reactive — preserve unsaved edits in sibling slots)
  const handleAdSlotUpdate = async (slotId, fields) => {
    try {
      const mergedFields = { ...(adSettings[slotId] || {}), ...fields, id: slotId };
      const updated = await api.updateAdSlot(slotId, mergedFields);
      setAdSettings((prev) => ({
        ...prev,
        [slotId]: updated?.[slotId] || mergedFields
      }));
      setSavedSlotId(slotId);
      setTimeout(() => setSavedSlotId(null), 2500);
    } catch (err) {
      alert(`Failed to update ad slot "${slotId}" in cloud database: ${err.message}`);
    }
  };



  const handleResolveDMCA = async (id) => {
    if (window.confirm('Resolve this DMCA notice and permanently suppress the target stream against future ingestion?')) {
      try {
        await api.resolveDMCARequest(id);
        const updated = await api.getDMCARequests();
        setDmcaList(updated);
        await loadData();
        alert('DMCA notice resolved and target stream suppressed.');
      } catch (err) {
        alert(`Failed to resolve DMCA notice: ${err.message || 'Database mutation rejected.'}`);
      }
    }
  };

  // 1. Master Login Gate
  if (!isLoggedIn) {
    return (
      <div className="min-h-[80vh] flex items-center justify-center p-4">
        <div className="w-full max-w-md p-8 rounded-3xl glass-panel shadow-2xl">
          <div className="text-center mb-6">
            <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-500">
              <i className="ri-shield-keyhole-fill not-italic text-3xl"></i>
            </div>
            <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">HornyLeaks Admin</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Private Dashboard & Database Management
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Master Password
              </label>
              <input
                type="password"
                required
                autoFocus
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Enter admin master password"
                className="w-full px-4 py-3 bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 rounded-2xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-rose-500"
              />
            </div>

            {authErrorMsg && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-2xl text-xs text-rose-500 flex items-start gap-2">
                <i className="ri-error-warning-fill not-italic text-sm mt-0.5 shrink-0"></i>
                <span>{authErrorMsg}</span>
              </div>
            )}

            {authSuccessMsg && (
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl text-xs text-emerald-500 flex items-start gap-2">
                <i className="ri-checkbox-circle-fill not-italic text-sm mt-0.5 shrink-0"></i>
                <span>{authSuccessMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-3 rounded-full bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-rose-600/20 transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              {authLoading && <i className="ri-loader-4-line not-italic animate-spin"></i>}
              {authLoading ? 'Authenticating...' : 'Sign In to Dashboard'}
            </button>

            <button
              type="button"
              onClick={onBack}
              className="w-full text-center text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 pt-2"
            >
              ← Return to public site
            </button>
          </form>
        </div>
      </div>
    );
  }

  // 2. Main Admin Dashboard
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Top Admin Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 sm:p-6 rounded-2xl glass-panel">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-rose-600 to-rose-500 flex items-center justify-center text-white shadow-md shadow-rose-600/20 shrink-0">
            <i className="ri-shield-keyhole-fill not-italic text-xl"></i>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-xl font-extrabold text-slate-900 dark:text-white">
                HornyLeaks Administration
              </h1>
              {user ? (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 font-mono whitespace-nowrap inline-flex items-center">
                  AUTH: {user.email}
                </span>
              ) : (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 font-mono whitespace-nowrap inline-flex items-center">
                  LOCAL OFFLINE
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Manage video catalog, configure ad slots, and control database syncing.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0 self-stretch sm:self-auto">
          <button
            onClick={onBack}
            className="flex-1 sm:flex-none px-4 py-2 rounded-full glass-button text-xs font-semibold text-center"
          >
            View Public Site
          </button>
          <button
            onClick={handleLogout}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-rose-500/10 text-rose-500 hover:bg-rose-600 hover:text-white text-xs font-semibold border border-rose-500/20 transition-all cursor-pointer"
          >
            <i className="ri-logout-box-r-line not-italic text-sm"></i> Logout
          </button>
        </div>
      </div>

      {/* Local Mode Notice Banner */}
      {!user && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-600 dark:text-amber-400">
          <div className="flex items-center gap-2">
            <i className="ri-shield-alert-line text-lg shrink-0"></i>
            <span>
              <strong>Local Mode Notice:</strong> You are signed in with local storage credentials. Supabase Cloud RLS requires authentication with your Supabase email & password for cloud writes.
            </span>
          </div>
          <button
            onClick={handleLogout}
            className="px-3 py-1.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-600 dark:text-amber-300 font-bold text-xs transition-all cursor-pointer"
          >
            Switch to Supabase Login
          </button>
        </div>
      )}

      {/* Tabs Navigation (Responsive Mobile Bottom Sheet & Desktop Segmented Bar) */}
      {(() => {
        const slotCount = Object.keys(adSettings).filter((k) => k.startsWith('slot_')).length || 9;
        const ADMIN_TABS = [
          { id: 'videos', label: 'Videos', icon: 'ri-movie-2-line', badge: videos.length },
          { id: 'review', label: 'Review Queue', desktopLabel: 'Review Queue', icon: 'ri-checkbox-multiple-line', badge: pendingVideos.length },
          { id: 'crawler', label: 'Crawler & Sources', desktopLabel: 'Crawler', icon: 'ri-radar-line', badge: crawlerSources.length },
          {
            id: 'ads',
            label: 'Ad Network Manager',
            desktopLabel: 'Ad Manager',
            icon: 'ri-megaphone-line',
            badge: `${slotCount} Slots`,
            shortBadge: `${slotCount}`
          },
          { id: 'dmca', label: 'DMCA Requests', desktopLabel: 'DMCA', icon: 'ri-shield-check-line', badge: dmcaList.filter((d) => d.status === 'pending').length },
          { id: 'quarantine', label: 'Dead Streams', desktopLabel: 'Dead Streams', icon: 'ri-error-warning-line', badge: deadVideos.length },
        ];
        const currentTabObj = ADMIN_TABS.find((t) => t.id === activeTab) || ADMIN_TABS[0];

        return (
          <div className="space-y-2">
            {/* Mobile View: Clean Section Dropdown Button */}
            <div className="sm:hidden">
              <button
                type="button"
                onClick={() => setIsMobileNavOpen(true)}
                className="w-full flex items-center justify-between p-3 rounded-2xl glass-card border border-slate-200/80 dark:border-white/10 active:scale-[0.99] transition-all cursor-pointer shadow-sm"
                aria-label="Select admin section"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center shrink-0">
                    <i className={`${currentTabObj.icon} text-base`}></i>
                  </div>
                  <div className="text-left min-w-0">
                    <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">Current Section</span>
                    <span className="block text-xs font-extrabold text-slate-900 dark:text-white truncate">
                      {currentTabObj.label}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {currentTabObj.badge !== null && currentTabObj.badge !== undefined && (
                    <span className="text-[10px] font-sans font-bold px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-500 border border-rose-500/20">
                      {currentTabObj.shortBadge || currentTabObj.badge}
                    </span>
                  )}
                  <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/[0.06] flex items-center justify-center text-slate-400">
                    <i className="ri-arrow-down-s-line text-sm"></i>
                  </div>
                </div>
              </button>

              {/* Mobile Bottom Sheet Modal */}
              {isMobileNavOpen && (
                <div
                  className="fixed inset-0 z-50 flex items-end justify-center"
                  data-react-modal="true"
                  role="dialog"
                  aria-modal="true"
                  aria-label="Admin Tools Navigation"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setIsMobileNavOpen(false);
                  }}
                >
                  {/* Backdrop */}
                  <div
                    className="fixed inset-0 bg-black/75 backdrop-blur-sm transition-opacity animate-in fade-in duration-200"
                    onClick={() => setIsMobileNavOpen(false)}
                  />
                  {/* Sheet container */}
                  <div
                    className="relative z-10 w-full max-h-[82vh] overflow-y-auto bg-white dark:bg-[#0E121E] border-t border-slate-200 dark:border-white/15 rounded-t-3xl p-5 shadow-2xl animate-in slide-in-from-bottom duration-200 text-slate-900 dark:text-white"
                    style={{ paddingBottom: 'calc(1.5rem + env(safe-area-inset-bottom, 0px))' }}
                  >
                    {/* Pull handle */}
                    <div className="w-12 h-1.5 bg-slate-300 dark:bg-white/20 rounded-full mx-auto mb-4" />

                    <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-white/[0.08] mb-3">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-400 flex items-center gap-2">
                        <i className="ri-dashboard-line text-rose-500 text-sm"></i>
                        Admin Tools Navigation
                      </h3>
                      <button
                        onClick={() => setIsMobileNavOpen(false)}
                        className="w-10 h-10 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/10 text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white flex items-center justify-center cursor-pointer"
                        aria-label="Close menu"
                      >
                        <i className="ri-close-line text-base"></i>
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      {ADMIN_TABS.map((tab) => {
                        const isSelected = activeTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            onClick={() => {
                              setActiveTab(tab.id);
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-rose-600 text-white shadow-lg shadow-rose-600/30'
                                : 'hover:bg-slate-100 text-slate-700 dark:hover:bg-white/[0.08] dark:text-slate-200 dark:hover:text-white'
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              <div className={`w-8 h-8 rounded-xl flex items-center justify-center text-sm ${
                                isSelected ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-white/[0.06] text-rose-500'
                              }`}>
                                <i className={tab.icon}></i>
                              </div>
                              <span className="text-xs font-bold">{tab.label}</span>
                            </div>
                            {tab.badge !== null && tab.badge !== undefined && (
                              <span className={`text-[11px] font-sans font-bold tabular-nums px-2 py-0.5 rounded-full ${
                                isSelected ? 'bg-black/30 text-white' : 'bg-slate-100 text-slate-600 border border-slate-200 dark:bg-white/[0.08] dark:text-slate-300 dark:border-white/10'
                              }`}>
                                {tab.badge}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Desktop / Tablet View: Modern Wrap-Aware Segmented Tab Bar (Zero Hiding on PC) */}
            <div className="hidden sm:flex flex-wrap items-center gap-1.5 pb-2 border-b border-slate-200/80 dark:border-white/[0.08]">
              {ADMIN_TABS.map((tab) => {
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-rose-600 text-white shadow-md shadow-rose-600/30'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <i className={`${tab.icon} not-italic text-sm ${isSelected ? 'text-white' : 'text-rose-500'}`}></i>
                    <span>{tab.desktopLabel || tab.label}</span>
                    {tab.badge !== null && tab.badge !== undefined && (
                      <span
                        className={`text-[10px] font-sans font-bold tabular-nums px-1.5 py-0.5 rounded-full ${
                          isSelected
                            ? 'bg-black/25 text-white'
                            : 'bg-slate-200/60 dark:bg-white/[0.08] text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {tab.shortBadge || tab.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* TAB 1: VIDEOS MANAGEMENT */}
      {activeTab === 'videos' && (() => {
        const filteredCatalogVideos = videos.filter((vid) => {
          if (!catalogSearch) return true;
          const q = catalogSearch.toLowerCase();
          const titleMatch = (vid.title || '').toLowerCase().includes(q);
          const categoryMatch = (vid.category || '').toLowerCase().includes(q);
          const embedMatch = (vid.embed_url || '').toLowerCase().includes(q);
          const tagsMatch = Array.isArray(vid.tags) && vid.tags.some((t) => (t || '').toLowerCase().includes(q));
          return titleMatch || categoryMatch || embedMatch || tagsMatch;
        });

        const totalPages = Math.max(1, Math.ceil(filteredCatalogVideos.length / catalogPageSize));
        const safePage = Math.min(catalogPage, totalPages);
        const startIndex = (safePage - 1) * catalogPageSize;
        const paginatedCatalogVideos = filteredCatalogVideos.slice(startIndex, startIndex + catalogPageSize);

        return (
          <div id="admin-catalog-top" className="space-y-4">
            {/* Catalog Header & Action */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span>Video Catalog</span>
                  <span className="text-[10px] font-sans font-bold px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-500 border border-rose-500/20">
                    {filteredCatalogVideos.length} Streams
                  </span>
                </h2>
                <p className="text-[11px] text-slate-400">
                  Showing {filteredCatalogVideos.length === 0 ? 0 : startIndex + 1}–{Math.min(startIndex + catalogPageSize, filteredCatalogVideos.length)} of {filteredCatalogVideos.length} videos
                </p>
              </div>

              <button
                onClick={() => {
                  setEditingVideo(null);
                  setVideoForm({
                    title: '',
                    embed_url: '',
                    thumbnail_url: '',
                    duration: '10:00',
                    category: 'Trending',
                    quality: '4K UHD',
                    rating: 98,
                    tags: 'trending, viral',
                    is_featured: false
                  });
                  setIsAddModalOpen(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-md shadow-rose-600/20 transition-all cursor-pointer shrink-0"
              >
                <i className="ri-add-line not-italic text-sm"></i> Add Video Embed
              </button>
            </div>

            {/* Catalog Quick Filter / Search Bar & Page Sizer */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 p-2 rounded-2xl glass-panel">
              <div className="relative flex-1">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <i className="ri-search-line text-xs"></i>
                </div>
                <input
                  type="text"
                  value={catalogSearch}
                  onChange={(e) => {
                    setCatalogSearch(e.target.value);
                    setCatalogPage(1);
                  }}
                  placeholder="Search catalog by title, embed URL, category, or tags..."
                  className="w-full pl-8 pr-8 py-2 bg-slate-100/70 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-rose-500 transition-all"
                />
                {catalogSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setCatalogSearch('');
                      setCatalogPage(1);
                    }}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-white"
                  >
                    <i className="ri-close-line text-xs"></i>
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                <span className="text-[11px] font-semibold text-slate-400">Per page:</span>
                <div className="flex gap-1">
                  {[10, 20, 50].map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => {
                        setCatalogPageSize(size);
                        setCatalogPage(1);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        catalogPageSize === size
                          ? 'bg-rose-600 text-white shadow-sm'
                          : 'bg-slate-100 dark:bg-white/[0.04] text-slate-500 hover:text-white border border-slate-200 dark:border-white/5'
                      }`}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 1. Mobile Cards View (< 640px) */}
            <div className="sm:hidden space-y-3">
              {paginatedCatalogVideos.length === 0 ? (
                <div className="p-8 text-center glass-panel rounded-2xl text-slate-400 text-xs">
                  No videos matched your search filter.
                </div>
              ) : (
                paginatedCatalogVideos.map((vid) => (
                  <div key={`m-vid-${vid.id}`} className="p-3.5 rounded-2xl glass-card border border-slate-200/80 dark:border-white/10 space-y-3">
                    <div className="flex gap-3">
                      <div className="relative w-24 aspect-video rounded-xl overflow-hidden bg-slate-950 shrink-0">
                        <img src={vid.thumbnail_url} alt="" className="w-full h-full object-cover" />
                        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[9px] font-bold text-white">
                          {vid.duration || 'Stream'}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="font-bold text-xs text-slate-900 dark:text-white line-clamp-2 flex items-center gap-1.5">
                          <span>{vid.title}</span>
                        </div>
                        <div className="flex items-center gap-2 text-[10px]">
                          <span className="px-2 py-0.5 rounded-full font-bold bg-rose-500/10 text-rose-500 border border-rose-500/20">
                            {vid.category}
                          </span>
                          <span className="text-emerald-500 font-bold">{vid.rating || 98}%</span>
                          <span className="text-slate-400 font-mono">{(vid.views || 0).toLocaleString()} views</span>
                        </div>
                      </div>
                    </div>

                    <div className="text-[10px] text-slate-400 font-mono truncate bg-slate-100/60 dark:bg-white/[0.03] p-1.5 rounded-lg">
                      {vid.embed_url}
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200/60 dark:border-white/5">
                      <button
                        type="button"
                        onClick={() => handleEditClick(vid)}
                        className="py-2 rounded-xl glass-button text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <i className="ri-edit-line text-sm"></i> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteVideo(vid.id)}
                        className="py-2 rounded-xl bg-rose-500/10 text-rose-500 hover:bg-rose-600 hover:text-white transition-all text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <i className="ri-delete-bin-line text-sm"></i> Delete
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* 2. Desktop Table View (>= 640px) */}
            <div className="hidden sm:block overflow-x-auto rounded-2xl glass-panel">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100/80 dark:bg-white/[0.04] text-slate-500 dark:text-slate-400 uppercase font-semibold border-b border-slate-200 dark:border-white/10">
                  <tr>
                    <th className="p-3.5">Thumbnail</th>
                    <th className="p-3.5">Title & Embed URL</th>
                    <th className="p-3.5">Category</th>
                    <th className="p-3.5">Rating</th>
                    <th className="p-3.5">Views</th>
                    <th className="p-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                  {paginatedCatalogVideos.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-400 text-xs">
                        No videos matched your search filter.
                      </td>
                    </tr>
                  ) : (
                    paginatedCatalogVideos.map((vid) => (
                      <tr key={vid.id} className="hover:bg-slate-100/50 dark:hover:bg-white/[0.02] transition-colors">
                        <td className="p-3.5 w-24">
                          <div className="relative w-20 aspect-video rounded-xl overflow-hidden bg-slate-950">
                            <img src={vid.thumbnail_url} alt="" className="w-full h-full object-cover" />
                          </div>
                        </td>
                        <td className="p-3.5">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900 dark:text-white line-clamp-1">{vid.title}</span>
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono truncate max-w-md">
                            {vid.embed_url}
                          </div>
                        </td>
                        <td className="p-3.5">
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-500 border border-rose-500/20">
                            {vid.category}
                          </span>
                        </td>
                        <td className="p-3.5">
                          <span className="font-bold text-emerald-500 dark:text-emerald-400">{vid.rating || 98}%</span>
                        </td>
                        <td className="p-3.5 font-mono text-slate-600 dark:text-slate-300">
                          {(vid.views || 0).toLocaleString()}
                        </td>
                        <td className="p-3.5 text-right space-x-1 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleEditClick(vid)}
                            className="p-2 rounded-xl glass-button cursor-pointer"
                            title="Edit video"
                          >
                            <i className="ri-edit-line not-italic text-sm"></i>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteVideo(vid.id)}
                            className="p-2 rounded-xl bg-rose-500/10 text-rose-500 hover:bg-rose-500 hover:text-white transition-all cursor-pointer"
                            title="Delete video"
                          >
                            <i className="ri-delete-bin-line not-italic text-sm"></i>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Catalog Pagination Controls */}
            {filteredCatalogVideos.length > catalogPageSize && (
              <Pagination
                currentPage={safePage}
                totalItems={filteredCatalogVideos.length}
                pageSize={catalogPageSize}
                onPageChange={(p) => {
                  setCatalogPage(p);
                  const el = document.getElementById('admin-catalog-top');
                  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
              />
            )}
          </div>
        );
      })()}

      {/* TAB: REVIEW QUEUE (CONTENT MODERATION UX13) */}
      {activeTab === 'review' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <i className="ri-checkbox-multiple-line not-italic text-rose-500"></i>
                Staging & Review Queue
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Videos from sources configured for review before being visible to public visitors.
              </p>
            </div>
            {pendingVideos.length > 0 && (
              <button
                onClick={handleBatchApproveAll}
                className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-600/20 active:scale-95 transition-all cursor-pointer"
              >
                <i className="ri-check-double-line not-italic text-sm"></i>
                Approve All ({pendingVideos.length})
              </button>
            )}
          </div>

          {pendingVideos.length === 0 ? (
            <div className="p-8 text-center rounded-2xl glass-panel">
              <i className="ri-checkbox-circle-line not-italic text-3xl text-emerald-500 mb-2 block"></i>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Review Queue is Clear</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                All imported streams are approved and active in the public catalog.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Cards (<640px) — eliminates horizontal min-w-[600px] overflow */}
              <div className="sm:hidden space-y-3">
                {pendingVideos.map((vid) => (
                  <div key={`m-rev-${vid.id}`} className="p-3.5 rounded-2xl glass-panel border border-slate-200/80 dark:border-white/10 space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-24 aspect-video rounded-lg overflow-hidden bg-slate-950 shrink-0">
                        <img
                          src={vid.thumbnail_url || '/icon.png'}
                          alt=""
                          className="w-full h-full object-cover"
                          onError={(e) => { e.currentTarget.src = '/icon.png'; }}
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="font-bold text-xs text-slate-900 dark:text-white line-clamp-2">{vid.title}</div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="px-2 py-0.5 rounded-full font-bold bg-rose-500/10 text-rose-500 border border-rose-500/20">{vid.category}</span>
                          <span className="font-mono text-slate-500 dark:text-slate-400">{vid.duration || '10:00'}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pt-2 border-t border-slate-200/60 dark:border-white/[0.06]">
                      <button
                        onClick={() => handleApproveVideo(vid.id)}
                        className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-emerald-600/10 hover:bg-emerald-600 text-emerald-600 hover:text-white font-bold text-xs transition-all cursor-pointer flex items-center justify-center gap-1"
                      >
                        <i className="ri-check-line not-italic text-sm"></i> Approve
                      </button>
                      <button
                        onClick={() => handleRejectVideo(vid.id)}
                        className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-rose-600/10 hover:bg-rose-600 text-rose-600 hover:text-white font-bold text-xs transition-all cursor-pointer flex items-center justify-center gap-1"
                      >
                        <i className="ri-close-line not-italic text-sm"></i> Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table (>=640px) */}
              <div className="hidden sm:block rounded-2xl glass-panel overflow-x-auto border border-slate-200/80 dark:border-white/10 scrollbar-none">
                <table className="w-full min-w-[600px] text-left text-xs text-slate-600 dark:text-slate-300">
                <thead className="bg-slate-100/70 dark:bg-white/[0.03] text-slate-800 dark:text-slate-200 uppercase font-mono text-[10px] tracking-wider border-b border-slate-200/80 dark:border-white/10">
                  <tr>
                    <th className="p-3.5">Preview</th>
                    <th className="p-3.5">Title & Source</th>
                    <th className="p-3.5">Category</th>
                    <th className="p-3.5">Duration</th>
                    <th className="p-3.5 text-right">Moderation Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-white/[0.05]">
                  {pendingVideos.map((vid) => (
                    <tr key={vid.id} className="hover:bg-slate-50/50 dark:hover:bg-white/[0.02]">
                      <td className="p-3.5 w-24">
                        <div className="relative aspect-video rounded-lg overflow-hidden bg-slate-950">
                          <img
                            src={vid.thumbnail_url || '/icon.png'}
                            alt=""
                            className="w-full h-full object-cover"
                            onError={(e) => { e.currentTarget.src = '/icon.png'; }}
                          />
                        </div>
                      </td>
                      <td className="p-3.5 max-w-xs sm:max-w-md">
                        <div className="font-bold text-slate-900 dark:text-white truncate">{vid.title}</div>
                        <div className="text-[11px] text-slate-400 font-mono truncate">{vid.embed_url}</div>
                      </td>
                      <td className="p-3.5">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-500 border border-rose-500/20">
                          {vid.category}
                        </span>
                      </td>
                      <td className="p-3.5 font-mono text-slate-600 dark:text-slate-300">
                        {vid.duration || '10:00'}
                      </td>
                      <td className="p-3.5 text-right space-x-2">
                        <button
                          onClick={() => handleApproveVideo(vid.id)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600/10 hover:bg-emerald-600 text-emerald-600 hover:text-white font-bold text-xs transition-all cursor-pointer"
                          title="Publish video to public catalog"
                        >
                          <i className="ri-check-line not-italic text-sm mr-1"></i> Approve
                        </button>
                        <button
                          onClick={() => handleRejectVideo(vid.id)}
                          className="px-3 py-1.5 rounded-xl bg-rose-600/10 hover:bg-rose-600 text-rose-600 hover:text-white font-bold text-xs transition-all cursor-pointer"
                          title="Reject and exclude from catalog"
                        >
                          <i className="ri-close-line not-italic text-sm mr-1"></i> Reject
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB: CRAWLER & TARGET ENGINE */}
      {activeTab === 'crawler' && (
        <div className="space-y-6">
          {/* Top Engine Control Banner */}
          <div className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6 rounded-2xl glass-panel">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <i className="ri-radar-line not-italic text-rose-500 text-xl"></i>
                Video Crawler & Auto-Sync Engine
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Configure external target websites, set custom video limiters per source, and trigger real-time background syncs.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => handleTriggerSync(null)}
                disabled={isSyncingEngine}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-all shadow-md shadow-rose-600/20 active:scale-95 disabled:opacity-50"
              >
                <i className={`${isSyncingEngine ? 'ri-loader-4-line animate-spin' : 'ri-flashlight-fill'} not-italic text-sm`}></i>
                {isSyncingEngine ? 'Syncing...' : 'Sync All Active Sources'}
              </button>

              <button
                type="button"
                onClick={handleInspectLatestRun}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl glass-button text-xs font-bold text-slate-700 dark:text-slate-200"
                title="View live workflow steps & plain-text logs from GitHub Actions"
              >
                <i className="ri-terminal-box-line not-italic text-cyan-500 text-sm"></i>
                Live Logs
              </button>

              <button
                onClick={() => {
                  setActiveTab('quarantine');
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl glass-button text-xs font-bold"
              >
                <i className="ri-shield-check-line not-italic text-emerald-500 text-sm"></i>
                Stream Health Status
              </button>
            </div>
          </div>

          {/* Honest Sync Status Banner & Unconfigured Action Center */}
          {syncStatus && (
            <div className={`p-4 rounded-2xl border text-xs font-semibold animate-fade-in ${
              syncStatus.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                : syncStatus.type === 'loading'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-500'
                : syncStatus.type === 'unconfigured'
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-500'
            }`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <i className={`${
                    syncStatus.type === 'success'
                      ? 'ri-checkbox-circle-fill text-emerald-500 text-lg'
                      : syncStatus.type === 'loading'
                      ? 'ri-loader-4-line animate-spin text-rose-500 text-lg'
                      : syncStatus.type === 'unconfigured'
                      ? 'ri-information-fill text-amber-500 text-lg'
                      : 'ri-error-warning-fill text-rose-500 text-lg'
                  } not-italic shrink-0 mt-0.5`}></i>
                  <div>
                    <div className="font-bold text-sm">
                      {syncStatus.type === 'success' && 'Crawler Sync Dispatched'}
                      {syncStatus.type === 'loading' && 'Dispatching Crawler Sync...'}
                      {syncStatus.type === 'unconfigured' && 'Direct Serverless Dispatch Unconfigured'}
                      {(syncStatus.type === 'error' || syncStatus.type === 'unauthorized') && 'Sync Dispatch Failed'}
                    </div>
                    <div className="mt-1 text-slate-600 dark:text-slate-300 font-normal">
                      {syncStatus.message}
                    </div>
                    {syncStatus.jobId && (
                      <div className="mt-1.5 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                        Job Run ID: <span className="font-bold">{syncStatus.jobId}</span>
                      </div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSyncStatus(null)}
                  className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-white"
                  title="Dismiss"
                >
                  <i className="ri-close-line not-italic text-base"></i>
                </button>
              </div>

              {/* Helpful options when unconfigured or instructions are needed */}
              {syncStatus.type === 'unconfigured' && (
                <div className="mt-3 pt-3 border-t border-amber-500/20 grid grid-cols-1 md:grid-cols-2 gap-2 text-slate-700 dark:text-slate-300 font-normal">
                  <div className="p-3 rounded-xl bg-black/10 dark:bg-black/20 space-y-1.5">
                    <div className="font-bold text-xs flex items-center gap-1.5 text-slate-900 dark:text-white">
                      <i className="ri-github-fill not-italic text-sm"></i>
                      Option 1: 1-Click Trigger on GitHub
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Dispatches the live crawler runner instantly via GitHub Actions.
                    </p>
                    <a
                      href="https://github.com/thiyo-de/adcast-site/actions/workflows/auto-sync.yml"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold transition-all shadow-sm"
                    >
                      <span>Open GitHub Actions</span>
                      <i className="ri-external-link-line not-italic text-xs"></i>
                    </a>
                  </div>

                  <div className="p-3 rounded-xl bg-black/10 dark:bg-black/20 space-y-1.5">
                    <div className="font-bold text-xs flex items-center gap-1.5 text-slate-900 dark:text-white">
                      <i className="ri-terminal-box-line not-italic text-sm"></i>
                      Option 2: Run Locally via Terminal
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Run the sync engine directly on your development machine:
                    </p>
                    <code className="block p-1.5 rounded bg-black/30 text-[11px] font-mono text-amber-500 dark:text-amber-300 select-all">
                      npm --prefix adcast-sync-engine run sync
                    </code>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Live Sync Terminal (GitHub Actions Step Progress, Live Supabase Inserts & Console Logs) */}
          {syncTerminal && (
            <div className="rounded-2xl overflow-hidden border border-slate-700/80 bg-slate-950 text-slate-200 shadow-xl animate-fade-in">
              <div className="px-4 py-3 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      syncTerminal.status === 'completed'
                        ? syncTerminal.conclusion === 'success'
                          ? 'bg-emerald-400'
                          : 'bg-rose-500'
                        : 'bg-cyan-400 animate-pulse'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white flex flex-wrap items-center gap-2">
                      <span>Live Sync Terminal</span>
                      <span className="text-[11px] font-normal text-slate-400 truncate">
                        • {syncTerminal.targetName}
                      </span>
                      {syncTerminal.runNumber && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-cyan-300">
                          Run #{syncTerminal.runNumber}
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase ${
                          syncTerminal.status === 'completed'
                            ? syncTerminal.conclusion === 'success'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-rose-500/20 text-rose-300'
                            : 'bg-cyan-500/20 text-cyan-300'
                        }`}
                      >
                        {syncTerminal.status === 'completed'
                          ? syncTerminal.conclusion || 'completed'
                          : syncTerminal.status === 'waiting_for_runner'
                          ? 'waiting for runner'
                          : syncTerminal.status || 'running'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[11px]">
                  {syncTerminal.htmlUrl && (
                    <a
                      href={syncTerminal.htmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold inline-flex items-center gap-1"
                    >
                      <span>GitHub Run</span>
                      <i className="ri-external-link-line not-italic text-xs"></i>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => runSyncStatusPoll(true)}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 font-semibold inline-flex items-center gap-1"
                  >
                    <i className={`ri-refresh-line not-italic text-xs ${syncTerminal.polling ? 'animate-spin' : ''}`}></i>
                    <span>Refresh</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopSyncPolling();
                      setSyncTerminal(null);
                    }}
                    className="p-1 text-slate-400 hover:text-white"
                    title="Close Terminal"
                  >
                    <i className="ri-close-line not-italic text-base"></i>
                  </button>
                </div>
              </div>

              <div className="p-4 space-y-3 text-xs">
                {syncTerminal.error && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px]">
                    {syncTerminal.error}
                  </div>
                )}

                {syncTerminal.steps && syncTerminal.steps.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Workflow Steps
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {syncTerminal.steps.map((step) => {
                        const isDone = step.status === 'completed';
                        const isSuccess = isDone && step.conclusion === 'success';
                        const isSkipped = isDone && step.conclusion === 'skipped';
                        const isFailed = isDone && !isSuccess && !isSkipped;
                        const isActive = step.status === 'in_progress';

                        return (
                          <span
                            key={`${step.number}_${step.name}`}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-mono border ${
                              isSuccess
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                : isFailed
                                ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                                : isActive
                                ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                                : 'bg-slate-900 border-slate-800 text-slate-400'
                            }`}
                          >
                            <i
                              className={`not-italic text-xs ${
                                isSuccess
                                  ? 'ri-checkbox-circle-fill text-emerald-400'
                                  : isFailed
                                  ? 'ri-close-circle-fill text-rose-400'
                                  : isSkipped
                                  ? 'ri-skip-forward-line text-slate-500'
                                  : isActive
                                  ? 'ri-loader-4-line animate-spin text-cyan-300'
                                  : 'ri-time-line text-slate-500'
                              }`}
                            ></i>
                            <span>{step.name}</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <span>Live Database Inserts ({syncTerminal.liveVideos?.length || 0})</span>
                    {syncTerminal.lastUpdatedAt && (
                      <span className="font-mono font-normal text-slate-500">
                        Updated {new Date(syncTerminal.lastUpdatedAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>
                  {syncTerminal.liveVideos && syncTerminal.liveVideos.length > 0 ? (
                    <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                      {syncTerminal.liveVideos.map((vid) => (
                        <div
                          key={vid.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[11px]"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-mono font-bold text-[9px] shrink-0">
                              +NEW
                            </span>
                            <span className="text-slate-100 truncate font-medium">{vid.title}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px] text-slate-400">
                            <span>{crawlerSources.find((s) => s.id === vid.source_id)?.name || vid.source_name || vid.category}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="px-3 py-2 rounded-lg bg-slate-900/70 border border-slate-800/80 text-[11px] font-mono text-slate-400">
                      {syncTerminal.status === 'completed'
                        ? 'No new videos inserted during this run (either catalog limit reached or no unseen items).'
                        : 'Listening for new videos pushed to Supabase every 3s...'}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Runner Console Output
                  </div>
                  <pre className="p-3 rounded-xl bg-black/70 border border-slate-800 text-[11px] font-mono text-emerald-300/90 max-h-72 overflow-auto whitespace-pre-wrap leading-relaxed">
                    {syncTerminal.logs
                      ? syncTerminal.logs
                      : syncTerminal.status === 'completed'
                      ? 'Workflow completed, but plain-text runner logs could not be retrieved.'
                      : 'Job is active on GitHub Actions. Plain-text runner stdout streams automatically once the job finishes (~30-60s).'}
                  </pre>
                </div>
              </div>
            </div>
          )}

          {/* Form: Add / Edit Target Video Source */}
          <div className="p-5 sm:p-6 rounded-2xl glass-panel space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200/80 dark:border-white/10 pb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <i className="ri-add-circle-line not-italic text-rose-500"></i>
                {editingSourceId ? 'Edit Target Source' : 'Add New Target Video Source'}
              </h3>
              {editingSourceId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingSourceId(null);
                    setSourceForm({ name: '', url: '', category: 'Trending', video_limit: 15, type: 'json_api', auto_approve: true });
                  }}
                  className="text-xs text-slate-400 hover:text-rose-500 font-semibold"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <form onSubmit={handleSaveSource} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Source Display Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={sourceForm.name}
                    onChange={(e) => setSourceForm({ ...sourceForm, name: e.target.value })}
                    placeholder="e.g. HornyLeak (Latest Leaks)"
                    className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-rose-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Target Website Catalog URL *
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      required
                      value={sourceForm.url}
                      onChange={(e) => setSourceForm({ ...sourceForm, url: e.target.value })}
                      placeholder="https://www.eporner.com or https://site.com/feed"
                      className="min-w-0 flex-1 px-3.5 py-2.5 bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 rounded-xl text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-rose-500"
                    />
                    <button
                      type="button"
                      onClick={handleDiscoverUrl}
                      disabled={isDiscovering || !sourceForm.url}
                      className="min-h-[44px] sm:min-h-0 px-3.5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-all disabled:opacity-50 shrink-0 cursor-pointer"
                      title="Auto-detect source type and discover video streams"
                    >
                      {isDiscovering ? <i className="ri-loader-4-line not-italic animate-spin text-sm"></i> : <i className="ri-magic-line not-italic text-sm"></i>}
                      {isDiscovering ? 'Probing...' : 'Auto-Discover'}
                    </button>
                  </div>
                  {discoveryResult && (
                    <div className={`mt-2 p-2.5 rounded-xl text-xs border ${
                      discoveryResult.ok
                        ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500'
                        : 'bg-amber-500/10 border-amber-500/20 text-amber-500'
                    }`}>
                      <div className="font-bold flex items-center gap-1">
                        <i className={`${discoveryResult.ok ? 'ri-checkbox-circle-fill' : 'ri-alert-fill'} not-italic text-sm`}></i>
                        {discoveryResult.ok ? `Discovered: ${discoveryResult.detectedType}` : 'Discovery Notice'}
                      </div>
                      <div className="text-[11px] opacity-90">{discoveryResult.details?.message || discoveryResult.message}</div>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <CustomSelect
                  label="Adapter Type"
                  value={sourceForm.type || 'json_api'}
                  onChange={(val) => setSourceForm({ ...sourceForm, type: val })}
                  options={ADAPTER_TYPE_OPTIONS}
                />

                <CustomSelect
                  label="Default Category"
                  value={sourceForm.category}
                  onChange={(val) => setSourceForm({ ...sourceForm, category: val })}
                  options={CATEGORY_OPTIONS}
                />

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Video Limiter (per run)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="1"
                      max="100"
                      required
                      value={sourceForm.video_limit}
                      onChange={(e) => setSourceForm({ ...sourceForm, video_limit: e.target.value })}
                      className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 rounded-xl text-xs text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* Publication / Moderation Setting */}
              <div className="flex items-center gap-2 pt-1 border-t border-slate-200/60 dark:border-white/5">
                <input
                  type="checkbox"
                  id="auto_approve_toggle"
                  checked={sourceForm.auto_approve !== false}
                  onChange={(e) => setSourceForm({ ...sourceForm, auto_approve: e.target.checked })}
                  className="w-4 h-4 rounded text-rose-600 focus:ring-rose-500 cursor-pointer"
                />
                <label htmlFor="auto_approve_toggle" className="text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                  <strong>Auto-publish imported videos immediately</strong> (uncheck to route imported streams to the Review Queue first)
                </label>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shadow-md shadow-rose-600/20 active:scale-95 transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <i className="ri-save-line not-italic text-sm"></i>
                  {editingSourceId ? 'Update Target Source' : 'Save & Register Source'}
                </button>
              </div>
            </form>
          </div>

          {/* List: Configured Target Sources */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <i className="ri-list-check-2 not-italic text-cyan-500"></i>
                Configured Video Sources ({crawlerSources.length})
              </h3>
              <span className="text-xs text-slate-400">
                {crawlerSources.filter((s) => s.is_enabled).length} active, {crawlerSources.filter((s) => !s.is_enabled).length} paused
              </span>
            </div>

            {crawlerSources.length === 0 ? (
              <div className="p-8 text-center rounded-2xl glass-panel">
                <i className="ri-radar-line not-italic text-3xl text-slate-400 mb-2 block"></i>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">No sources registered yet</h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Add your first target website above to begin syncing videos automatically.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {crawlerSources.map((source) => (
                  <div
                    key={source.id}
                    className={`p-4 rounded-2xl glass-card flex flex-col md:flex-row md:items-center justify-between gap-4 transition-all border ${
                      source.is_enabled
                        ? 'border-slate-200/80 dark:border-white/10'
                        : 'border-slate-300/40 dark:border-white/5 opacity-60'
                    }`}
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {source.name}
                        </h4>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-500 border border-rose-500/20">
                          {source.category}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border border-cyan-500/20">
                          {source.type || source.source_type || 'json_api'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-500/10 text-slate-400 border border-slate-500/20">
                          Limit: {source.video_limit || 15}
                        </span>
                        {source.auto_approve === false && (
                          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/10 text-amber-500 border border-amber-500/20">
                            Queue Review
                          </span>
                        )}
                        {source.access_state === 'blocked_challenge' ? (
                          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-rose-500/10 text-rose-500 border border-rose-500/20 flex items-center gap-1">
                            <i className="ri-shield-alert-fill"></i> Challenge Blocked
                          </span>
                        ) : source.access_state?.startsWith('error:') ? (
                          <span
                            className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/10 text-amber-500 border border-amber-500/20 flex items-center gap-1"
                            title={source.access_state}
                          >
                            <i className="ri-error-warning-fill not-italic"></i> {source.access_state.replace(/^error:\s*/i, '')}
                          </span>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase ${
                              source.is_enabled
                                ? 'bg-emerald-500/10 text-emerald-500'
                                : 'bg-slate-500/10 text-slate-400'
                            }`}
                          >
                            {source.is_enabled ? 'Active' : 'Paused'}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono truncate">
                        <i className="ri-link text-xs"></i>
                        <a
                          href={source.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:text-rose-500 truncate"
                        >
                          {source.url}
                        </a>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleTriggerSync(source)}
                        disabled={isSyncingEngine || !source.is_enabled}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-600/10 hover:bg-rose-600 text-rose-500 hover:text-white text-xs font-bold transition-all disabled:opacity-40"
                        title="Fetch videos from this source right now"
                      >
                        <i className="ri-flashlight-line not-italic text-xs"></i>
                        Fetch Now
                      </button>

                      <button
                        onClick={() => handleToggleSource(source)}
                        className={`p-2 rounded-xl text-xs font-bold transition-all ${
                          source.is_enabled
                            ? 'bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20'
                            : 'bg-slate-500/10 text-slate-400 hover:bg-slate-500/20'
                        }`}
                        title={source.is_enabled ? 'Pause this source' : 'Activate this source'}
                      >
                        <i className={`${source.is_enabled ? 'ri-toggle-fill' : 'ri-toggle-line'} not-italic text-base`}></i>
                      </button>

                      <button
                        onClick={() => handleEditSource(source)}
                        className="p-2 rounded-xl glass-button text-slate-400 hover:text-slate-800 dark:hover:text-white"
                        title="Edit source settings"
                      >
                        <i className="ri-edit-line not-italic text-sm"></i>
                      </button>

                      <button
                        onClick={() => handleDeleteSource(source.id)}
                        className="p-2 rounded-xl bg-rose-500/10 text-rose-500 hover:bg-rose-600 hover:text-white transition-all"
                        title="Remove source"
                      >
                        <i className="ri-delete-bin-line not-italic text-sm"></i>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: AD NETWORK MANAGER */}
      {activeTab === 'ads' && (
        <div className="space-y-6">
          <div className="p-4 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 text-xs text-cyan-600 dark:text-cyan-300 flex items-center justify-between">
            <span>
              💡 <strong>Ad Placement:</strong> Manage verified <strong>ExoClick</strong> display, native, VAST, popunder, interstitial, and skyscraper zones below.
            </span>
            <span className="font-bold uppercase text-[10px] tracking-wider px-2.5 py-0.5 rounded-full bg-cyan-500/20">
              Live Synced
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {(() => {
              const preferredOrder = [
                'slot_top_banner',
                'slot_top_banner_mobile',
                'slot_native_feed',
                'slot_below_player',
                'slot_sticky_footer',
                'slot_sticky_footer_mobile',
                'slot_video_preroll',
                'slot_popunder',
                'slot_interstitial',
                'slot_mobile_interstitial',
                'slot_desktop_skyscraper_left',
                'slot_desktop_skyscraper_right'
              ];
              const slotKeys = Object.keys(adSettings).filter((k) => k.startsWith('slot_'));
              slotKeys.sort((a, b) => {
                const idxA = preferredOrder.indexOf(a);
                const idxB = preferredOrder.indexOf(b);
                if (idxA !== -1 && idxB !== -1) return idxA - idxB;
                if (idxA !== -1) return -1;
                if (idxB !== -1) return 1;
                return a.localeCompare(b);
              });
              return slotKeys.map((slotKey) => {
                const slot = adSettings[slotKey];
                const isSaved = savedSlotId === slotKey;

                return (
                <div
                  key={slotKey}
                  className="p-5 rounded-2xl glass-panel space-y-4 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <div>
                        <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-rose-500">
                          {slot.network}
                        </span>
                        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">{slot.name}</h3>
                      </div>

                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={slot.isActive}
                          onChange={(e) =>
                            handleAdSlotUpdate(slotKey, { isActive: e.target.checked })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-9 h-5 bg-slate-300 dark:bg-slate-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-500"></div>
                      </label>
                    </div>

                    {slotKey === 'slot_video_preroll' ? (
                      <div className="space-y-3 pt-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            ExoClick VAST Tag URL or Target Sponsor Link
                          </label>
                          <input
                            type="text"
                            value={slot.vastUrl || slot.targetUrl || ''}
                            onChange={(e) =>
                              setAdSettings({
                                ...adSettings,
                                [slotKey]: { ...slot, vastUrl: e.target.value, targetUrl: e.target.value }
                              })
                            }
                            placeholder="https://syndication.exoclick.com/splash.php?idzone=... or https://..."
                            className="w-full px-3 py-2 bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 rounded-xl text-xs text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                              Sponsor Title Overlay
                            </label>
                            <input
                              type="text"
                              value={slot.adTitle || ''}
                              onChange={(e) =>
                                setAdSettings({
                                  ...adSettings,
                                  [slotKey]: { ...slot, adTitle: e.target.value }
                                })
                              }
                              placeholder="Featured Sponsor..."
                              className="w-full px-3 py-2 bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 rounded-xl text-xs text-slate-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <CustomSelect
                              label="Frequency Cooldown"
                              value={slot.frequencyMinutes !== undefined ? slot.frequencyMinutes : 0}
                              onChange={(val) =>
                                setAdSettings({
                                  ...adSettings,
                                  [slotKey]: { ...slot, frequencyMinutes: Number(val) }
                                })
                              }
                              options={PREROLL_FREQUENCY_OPTIONS}
                            />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Ad Code (Raw HTML / JavaScript script tag / iframe)
                        </label>
                        <textarea
                          rows={4}
                          value={slot.code || ''}
                          onChange={(e) =>
                            setAdSettings({
                              ...adSettings,
                              [slotKey]: { ...slot, code: e.target.value }
                            })
                          }
                          placeholder="Paste ad script from network here..."
                          className="w-full px-3 py-2 bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 rounded-xl font-mono text-[11px] text-slate-900 dark:text-white focus:outline-none focus:border-rose-500"
                        />
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => handleAdSlotUpdate(slotKey, adSettings[slotKey])}
                    className="w-full flex items-center justify-center gap-2 py-2 rounded-xl glass-button text-xs font-bold"
                  >
                    {isSaved ? (
                      <span className="text-emerald-500 dark:text-emerald-400 flex items-center gap-1">
                        <i className="ri-check-line not-italic text-sm"></i> Saved!
                      </span>
                    ) : (
                      <span className="flex items-center gap-1">
                        <i className="ri-save-line not-italic text-cyan-500 text-sm"></i> Save Ad Code
                      </span>
                    )}
                  </button>
                </div>
              );
            });
          })()}
          </div>
        </div>
      )}



      {/* TAB 4: DMCA */}
      {activeTab === 'dmca' && (
        <div className="space-y-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">DMCA Notices & Takedowns</h2>
          {dmcaList.length === 0 ? (
            <div className="p-8 text-center rounded-2xl glass-card text-slate-400 text-xs">
              No takedown requests recorded. All clear!
            </div>
          ) : (
            <div className="space-y-3">
              {dmcaList.map((req) => (
                <div
                  key={req.id}
                  className="p-4 rounded-2xl glass-card flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-white text-xs">{req.claimant_name}</span>
                      <span className="text-slate-400 text-xs break-all">({req.claimant_email})</span>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          req.status === 'resolved'
                            ? 'bg-emerald-500/10 text-emerald-500'
                            : 'bg-amber-500/10 text-amber-500'
                        }`}
                      >
                        {req.status}
                      </span>
                    </div>
                    <p className="text-xs text-rose-500 font-mono mt-1 break-all">{req.video_url}</p>
                    {req.notes && <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 break-words">{req.notes}</p>}
                  </div>

                  {req.status === 'pending' && (
                    <button
                      onClick={() => handleResolveDMCA(req.id)}
                      className="min-h-[44px] sm:min-h-0 px-4 py-2 sm:py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0 self-start sm:self-center cursor-pointer"
                    >
                      Mark Resolved
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: DEAD STREAMS (QUARANTINE, SUSPECT & UNKNOWN) */}
      {activeTab === 'quarantine' && (() => {
        const quarantinedVideos = deadVideos.filter(
          (v) => v.health_state === 'quarantined' || v.health_state === 'dead' || v.is_active === false
        );
        const suspectVideos = deadVideos.filter((v) => v.health_state === 'suspect' && v.is_active !== false);
        const unknownVideos = deadVideos.filter((v) => v.health_state === 'unknown' && v.is_active !== false);

        const filteredDeadVideos =
          deadFilter === 'quarantined'
            ? quarantinedVideos
            : deadFilter === 'suspect'
            ? suspectVideos
            : deadFilter === 'unknown'
            ? unknownVideos
            : deadVideos;

        const DEAD_FILTER_TABS = [
          { id: 'all', label: 'All Flagged', count: deadVideos.length },
          { id: 'quarantined', label: 'Quarantined (Hidden)', count: quarantinedVideos.length },
          { id: 'suspect', label: 'Suspect (Buffering)', count: suspectVideos.length },
          { id: 'unknown', label: 'Unknown / Offline', count: unknownVideos.length }
        ];

        const formatCheckTime = (iso) => {
          if (!iso) return 'Never checked';
          try {
            return new Date(iso).toLocaleString();
          } catch {
            return iso;
          }
        };

        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl glass-panel">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <i className="ri-error-warning-line not-italic text-rose-500"></i>
                  Dead & Unhealthy Streams ({deadVideos.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Quarantined streams are hidden from the public site and automatically re-checked every 30 minutes — if a stream works again, it auto-restores.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleTriggerDeadHealthCheck}
                  disabled={isCheckingDeadHealth}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl glass-button text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <i className={`${isCheckingDeadHealth ? 'ri-loader-4-line animate-spin' : 'ri-heart-pulse-line'} not-italic text-emerald-500 text-sm`}></i>
                  {isCheckingDeadHealth ? 'Checking...' : 'Re-Check Health Now'}
                </button>

                {filteredDeadVideos.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPurgeScope(deadFilter === 'quarantined' ? 'quarantined' : 'shown');
                      setIsPurgePreviewOpen(true);
                    }}
                    disabled={isPurging}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-all shadow-sm shadow-rose-600/30 cursor-pointer"
                  >
                    <i className="ri-delete-bin-2-line not-italic text-sm"></i>
                    Delete All Shown ({filteredDeadVideos.length})
                  </button>
                )}
              </div>
            </div>

            {deadHealthNotice && (
              <div
                className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                  deadHealthNotice.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                    : deadHealthNotice.type === 'error'
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span>{deadHealthNotice.message}</span>
                  {deadHealthNotice.type === 'success' && syncTerminal && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('crawler')}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-bold text-[11px] inline-flex items-center gap-1"
                    >
                      <i className="ri-terminal-box-line not-italic"></i>
                      <span>Open Live Terminal</span>
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setDeadHealthNotice(null)}
                  className="text-slate-400 hover:text-white shrink-0"
                >
                  <i className="ri-close-line not-italic"></i>
                </button>
              </div>
            )}

            {/* Status Filter Pills */}
            <div className="flex flex-wrap items-center gap-2">
              {DEAD_FILTER_TABS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setDeadFilter(f.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                    deadFilter === f.id
                      ? 'bg-rose-600 text-white shadow-sm shadow-rose-600/30'
                      : 'glass-button text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <span>{f.label}</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${deadFilter === f.id ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-white/10'}`}>
                    {f.count}
                  </span>
                </button>
              ))}
            </div>

            {filteredDeadVideos.length === 0 ? (
              <div className="p-12 text-center rounded-2xl glass-panel">
                <i className="ri-checkbox-circle-line not-italic text-4xl text-emerald-500 mb-2 block"></i>
                <h3 className="text-sm font-bold text-slate-800 dark:text-white">No Streams in This Filter</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  All streams matching this health status are clean.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredDeadVideos.map((v) => {
                  const isHidden = v.is_active === false || v.health_state === 'quarantined' || v.health_state === 'dead';
                  const stateBadgeClass = isHidden
                    ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                    : v.health_state === 'suspect'
                    ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                    : 'bg-purple-500/15 text-purple-300 border-purple-500/30';

                  return (
                    <div key={v.id} className="p-4 rounded-2xl glass-card flex flex-col justify-between gap-3 border border-rose-500/20">
                      <div className="flex gap-3">
                        <button
                          type="button"
                          onClick={() => setPreviewVideo(v)}
                          className="relative w-24 h-16 rounded-xl bg-slate-800 overflow-hidden shrink-0 group cursor-pointer"
                          title="Click to watch & test video"
                        >
                          <img
                            src={v.thumbnail_url}
                            alt={v.title}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-black/50 opacity-80 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                            <i className="ri-play-circle-fill not-italic text-2xl text-white group-hover:text-rose-400"></i>
                          </div>
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 mb-1">
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border ${stateBadgeClass}`}>
                              {isHidden ? 'Quarantined' : (v.health_state || 'unknown')}
                            </span>
                            {!isHidden && (
                              <span className="text-[9px] font-semibold text-amber-400">Visible on site</span>
                            )}
                          </div>
                          <h4 className="text-xs font-bold text-slate-900 dark:text-white line-clamp-2">
                            {v.title}
                          </h4>
                          <div className="mt-1 flex items-center gap-1 text-[10px] text-rose-500 font-mono truncate">
                            <i className="ri-error-warning-line not-italic shrink-0"></i>
                            <span className="truncate">{v.dead_reason || 'Pending health check verification'}</span>
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            Duration: {v.duration} • {v.category}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            Last Checked: {formatCheckTime(v.last_health_check_at)}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/50 dark:border-white/[0.06]">
                        <button
                          type="button"
                          onClick={() => setPreviewVideo(v)}
                          className="flex items-center gap-1 text-[11px] font-bold text-cyan-400 hover:text-cyan-300 cursor-pointer"
                          title="Watch video to test if it works"
                        >
                          <i className="ri-play-circle-line not-italic text-sm"></i>
                          See Video
                        </button>

                        {isHidden ? (
                          <button
                            onClick={() => handleRestoreVideo(v.id)}
                            className="flex items-center gap-1 text-[11px] font-semibold text-emerald-500 hover:text-emerald-400 cursor-pointer"
                            title="Restore back to active public site"
                          >
                            <i className="ri-refresh-line not-italic"></i>
                            Restore
                          </button>
                        ) : (
                          <button
                            onClick={() => handleQuarantineDeadVideo(v.id)}
                            className="flex items-center gap-1 text-[11px] font-semibold text-amber-400 hover:text-amber-300 cursor-pointer"
                            title="Hide from public website immediately"
                          >
                            <i className="ri-eye-off-line not-italic"></i>
                            Hide
                          </button>
                        )}

                        <button
                          onClick={() => handleHardDeleteVideo(v.id)}
                          className="flex items-center gap-1 text-[11px] font-semibold text-rose-500 hover:text-rose-400 cursor-pointer"
                          title="Permanently remove from database"
                        >
                          <i className="ri-delete-bin-line not-italic"></i>
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* Add / Edit Video Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in overflow-y-auto">
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto p-5 sm:p-7 rounded-3xl bg-white dark:bg-[#0F1320] border border-slate-200 dark:border-white/15 shadow-2xl text-slate-900 dark:text-white scrollbar-none my-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <i className="ri-movie-2-line text-rose-500"></i>
                {editingVideo ? 'Edit Video Embed' : 'Add New Video Embed'}
              </h3>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/20 text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white flex items-center justify-center transition-all cursor-pointer"
                aria-label="Close modal"
              >
                <i className="ri-close-line text-base"></i>
              </button>
            </div>

            <form onSubmit={handleSaveVideo} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Title *</label>
                <input
                  type="text"
                  required
                  value={videoForm.title}
                  onChange={(e) => setVideoForm({ ...videoForm, title: e.target.value })}
                  placeholder="Video title"
                  className="w-full px-3 py-2 bg-slate-100/90 dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Video URL (YouTube, Instagram Reel, Facebook Video, or .mp4/.m3u8) *
                </label>
                <input
                  type="text"
                  required
                  value={videoForm.embed_url}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const parsed = parseToEmbedUrl(raw);
                    const suggestedThumb = getThumbnailForUrl(raw, '');
                    setVideoForm(prev => ({
                      ...prev,
                      embed_url: parsed,
                      thumbnail_url: prev.thumbnail_url || suggestedThumb
                    }));
                  }}
                  placeholder="Paste YouTube, Instagram, Facebook, or direct video URL"
                  className="w-full px-3 py-2 bg-slate-100/90 dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 rounded-xl text-xs text-slate-900 dark:text-white font-mono placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Thumbnail Image URL *
                </label>
                <input
                  type="text"
                  required
                  value={videoForm.thumbnail_url}
                  onChange={(e) => setVideoForm({ ...videoForm, thumbnail_url: e.target.value })}
                  placeholder="https://images.unsplash.com/..."
                  className="w-full px-3 py-2 bg-slate-100/90 dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <CustomSelect
                  label="Category"
                  value={videoForm.category}
                  onChange={(val) => setVideoForm({ ...videoForm, category: val })}
                  options={CATEGORY_OPTIONS}
                />

                <CustomSelect
                  label="Quality"
                  value={videoForm.quality}
                  onChange={(val) => setVideoForm({ ...videoForm, quality: val })}
                  options={QUALITY_OPTIONS}
                />

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Duration</label>
                  <input
                    type="text"
                    value={videoForm.duration}
                    onChange={(e) => setVideoForm({ ...videoForm, duration: e.target.value })}
                    placeholder="12:45"
                    className="w-full px-3.5 py-2.5 bg-slate-100/90 dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-rose-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tags (comma separated)
                </label>
                <input
                  type="text"
                  value={videoForm.tags}
                  onChange={(e) => setVideoForm({ ...videoForm, tags: e.target.value })}
                  placeholder="racing, tokyo, 4k"
                  className="w-full px-3 py-2 bg-slate-100/90 dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="feat"
                  checked={videoForm.is_featured}
                  onChange={(e) => setVideoForm({ ...videoForm, is_featured: e.target.checked })}
                  className="rounded bg-slate-100 dark:bg-white/[0.05] border-slate-300 dark:border-white/10 text-rose-600 focus:ring-0"
                />
                <label htmlFor="feat" className="text-xs text-slate-600 dark:text-slate-300">
                  Feature this video on homepage badge
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-4">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 dark:bg-white/10 dark:hover:bg-white/20 dark:text-slate-200 dark:hover:text-white text-xs font-semibold transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-md shadow-rose-600/30 transition-all cursor-pointer"
                >
                  Save Video
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Ad-Free Video Preview Modal (See Video) */}
      {previewVideo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md animate-fade-in overflow-y-auto">
          <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto flex flex-col p-5 sm:p-6 rounded-3xl bg-white dark:bg-[#0F1320] border border-slate-200 dark:border-white/15 shadow-2xl text-slate-900 dark:text-white my-auto space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-white/10">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-rose-500/15 text-rose-400 border border-rose-500/30">
                    {previewVideo.health_state || 'unknown'}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {previewVideo.category} • {previewVideo.duration}
                  </span>
                </div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  {previewVideo.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewVideo(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/10 text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Close preview"
              >
                <i className="ri-close-line text-base not-italic"></i>
              </button>
            </div>

            {/* Ad-Free Test Player */}
            <div className="relative w-full aspect-video bg-black rounded-2xl overflow-hidden border border-white/10">
              {isPreviewResolving ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-slate-300">
                  <div className="w-8 h-8 border-2 border-rose-500 border-t-transparent rounded-full animate-spin" />
                  <span>Resolving video stream...</span>
                </div>
              ) : previewError ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-2 bg-black/95">
                  <i className="ri-error-warning-fill not-italic text-3xl text-rose-500"></i>
                  <div className="text-sm font-bold text-white">Video Failed to Load / Play</div>
                  <p className="text-xs text-slate-400 max-w-md">
                    The media source returned a playback or network error. This confirms the stream is currently broken.
                  </p>
                  <button
                    type="button"
                    onClick={() => setPreviewError(false)}
                    className="mt-2 px-4 py-1.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <i className="ri-refresh-line not-italic mr-1"></i> Retry Player
                  </button>
                </div>
              ) : isDirectVideoUrl(previewMediaUrl) ? (
                <video
                  key={previewMediaUrl}
                  src={previewMediaUrl}
                  controls
                  autoPlay
                  playsInline
                  referrerPolicy="no-referrer"
                  onError={() => setPreviewError(true)}
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <iframe
                  key={previewMediaUrl}
                  src={previewMediaUrl}
                  title={previewVideo.title}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  className="w-full h-full border-0 bg-black"
                />
              )}
            </div>

            {/* Stream Diagnostics */}
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-rose-400 font-mono text-[11px]">
                  Reason: {previewVideo.dead_reason || 'None recorded'}
                </span>
                <span className="text-slate-400 text-[11px]">
                  Last Checked: {previewVideo.last_health_check_at ? new Date(previewVideo.last_health_check_at).toLocaleString() : 'Never'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 text-[11px] text-slate-500 dark:text-slate-300 truncate bg-black/20 px-2 py-1 rounded">
                  {previewMediaUrl || previewVideo.embed_url}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      navigator.clipboard.writeText(previewMediaUrl || previewVideo.embed_url);
                      setPreviewCopied(true);
                      setTimeout(() => setPreviewCopied(false), 2000);
                    } catch {}
                  }}
                  className="px-2.5 py-1 rounded-lg glass-button text-[11px] font-semibold shrink-0 cursor-pointer"
                >
                  {previewCopied ? 'Copied!' : 'Copy URL'}
                </button>
                <a
                  href={previewMediaUrl || previewVideo.embed_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1 rounded-lg glass-button text-[11px] font-semibold shrink-0"
                >
                  Open <i className="ri-external-link-line not-italic"></i>
                </a>
              </div>
            </div>

            {/* Quick Moderation Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-white/10">
              <button
                type="button"
                onClick={() => setPreviewVideo(null)}
                className="px-4 py-2 rounded-full glass-button text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {(previewVideo.is_active === false || previewVideo.health_state === 'quarantined' || previewVideo.health_state === 'dead') ? (
                  <button
                    type="button"
                    onClick={() => handleRestoreVideo(previewVideo.id)}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <i className="ri-refresh-line not-italic"></i>
                    Restore to Active
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleQuarantineDeadVideo(previewVideo.id)}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <i className="ri-eye-off-line not-italic"></i>
                    Hide (Quarantine)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleHardDeleteVideo(previewVideo.id)}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                >
                  <i className="ri-delete-bin-line not-italic"></i>
                  Hard Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Purge All Dead Videos Preview Modal */}
      {isPurgePreviewOpen && (() => {
        const purgeList =
          purgeScope === 'quarantined'
            ? deadVideos.filter((v) => v.health_state === 'quarantined' || v.health_state === 'dead' || v.is_active === false)
            : getDeadTabList();
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in">
          <div className="w-full max-w-xl max-h-[85vh] flex flex-col p-5 sm:p-6 rounded-3xl bg-white dark:bg-[#0F1320] border border-slate-200 dark:border-white/15 shadow-2xl text-slate-900 dark:text-white">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-white/10">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <i className="ri-error-warning-fill text-rose-500 not-italic"></i>
                Confirm Hard Delete All ({purgeList.length} Streams)
              </h3>
              <button
                type="button"
                onClick={() => !isPurging && setIsPurgePreviewOpen(false)}
                className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/10 text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <i className="ri-close-line text-sm not-italic"></i>
              </button>
            </div>

            <div className="py-3 text-xs text-slate-600 dark:text-slate-300">
              <p>
                All {purgeList.length} stream(s) shown in this tab will be <strong>permanently hard-deleted</strong> and their embed URLs saved into <code className="text-rose-400">suppressed_videos</code> so automated scrapers never re-import them.
              </p>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1 my-2 max-h-60 border border-slate-200 dark:border-white/10 rounded-xl p-2 bg-slate-50 dark:bg-black/40">
              {purgeList.map((v) => (
                <div key={v.id} className="flex items-center gap-3 p-2 rounded-lg bg-white dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.06]">
                  <img
                    src={v.thumbnail_url}
                    alt=""
                    className="w-12 h-8 object-cover rounded bg-slate-800 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {v.title}
                    </div>
                    <div className="text-[10px] text-rose-400 truncate">
                      Reason: {v.dead_reason || 'Marked unhealthy / broken'}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-4 border-t border-slate-200 dark:border-white/10">
              <button
                type="button"
                disabled={isPurging}
                onClick={() => setIsPurgePreviewOpen(false)}
                className="px-4 py-2 rounded-full glass-button text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPurging}
                onClick={handlePurgeAllDeadVideos}
                className="flex items-center gap-1.5 px-5 py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-md shadow-rose-600/30 disabled:opacity-50"
              >
                <i className="ri-delete-bin-2-fill not-italic"></i>
                {isPurging
                  ? `Deleting ${purgeProgress.done}/${purgeProgress.total}...`
                  : `Hard Delete All (${purgeList.length})`}
              </button>
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}
