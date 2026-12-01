import React, { useEffect, useState } from 'react';

export default function Legal({ onBack, defaultTab = 'terms' }) {
  const [activeTab, setActiveTab] = useState(defaultTab);

  useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-8 pb-4 sm:pb-6 space-y-6">
      <button
        onClick={onBack}
        className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-full glass-button text-xs font-bold active:scale-95 transition-all cursor-pointer"
      >
        <i className="ri-arrow-left-line not-italic text-sm"></i> Back
      </button>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200/80 dark:border-white/10 pb-3">
        <button
          onClick={() => setActiveTab('terms')}
          className={`flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'terms'
              ? 'bg-rose-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06]'
          }`}
        >
          <i className="ri-file-text-line not-italic text-sm"></i>
          Terms of Service
        </button>

        <button
          onClick={() => setActiveTab('privacy')}
          className={`flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'privacy'
              ? 'bg-rose-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06]'
          }`}
        >
          <i className="ri-lock-line not-italic text-sm"></i>
          Privacy Policy
        </button>
      </div>

      {/* Content */}
      <div className="p-6 sm:p-8 rounded-2xl glass-panel space-y-4 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
        {activeTab === 'terms' ? (
          <>
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">Terms of Service</h1>
            <p className="text-slate-500 dark:text-slate-400">Last updated: December 2026</p>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white pt-2">1. Acceptance of Terms</h3>
            <p>
              By accessing and using HornyLeaks, you agree to comply with and be bound by these Terms of Service. If you do not agree, please discontinue using the service immediately.
            </p>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white pt-2">2. Nature of Service</h3>
            <p>
              HornyLeaks is an automated web index that displays third-party video embeds. We do not host, store, convert, or distribute copyrighted video files on our own servers. All content shown is publicly available on external networks.
            </p>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white pt-2">3. User Age Eligibility</h3>
            <p>
              You must be at least 18 years of age (or the legal age of majority in your jurisdiction) to access this platform. By continuing to use the site, you verify that you fulfill this age requirement.
            </p>
          </>
        ) : (
          <>
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">Privacy Policy</h1>
            <p className="text-slate-500 dark:text-slate-400">Last updated: December 2026</p>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white pt-2">1. Information We Do Not Collect</h3>
            <p>
              HornyLeaks does not require public user registrations, passwords, or personal identity profiles. General browsing is completely anonymous.
            </p>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white pt-2">2. Local Browser Storage</h3>
            <p>
              We utilize your browser&apos;s localStorage solely to remember your 18+ age verification choice, theme preference, watch history, and locally saved bookmarks. This data remains on your physical device.
            </p>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white pt-2">3. Third-Party Advertising</h3>
            <p>
              Third-party advertising partners (such as ExoClick) may use cookies or scripts to serve relevant advertisements. These partners adhere to their respective privacy guidelines.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
