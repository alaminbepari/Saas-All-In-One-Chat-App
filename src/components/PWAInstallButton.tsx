import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Download, MoreVertical, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { modalBackdropVariants, modalDialogVariants } from '../lib/motionConfig';

interface PWAInstallButtonProps {
  siteName?: string;
  compact?: boolean;
}

export function PWAInstallButton({ siteName = 'Zelora AI', compact = false }: PWAInstallButtonProps) {
  const { isInstalled, isIOS, isAndroid, installAction, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Automatically suppress once running as an installed standalone PWA
  if (isInstalled || installAction === 'hidden') {
    return null;
  }

  const handleClick = async () => {
    if (installAction === 'native-prompt') {
      const accepted = await install();
      if (!accepted) {
        // User dismissed native dialog — keep button available
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className={
          compact
            ? 'inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-full border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#212121] hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] text-xs font-medium text-[#0D0D0D] dark:text-white transition-colors whitespace-nowrap'
            : 'w-full py-2 px-4 rounded-full border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#212121] hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] text-[13px] font-medium text-[#0D0D0D] dark:text-white inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap'
        }
      >
        <Download className="w-3.5 h-3.5 shrink-0 text-[#4F6BFF]" />
        <span>{compact ? 'Install' : isIOS ? 'Install on iPhone' : 'Install App'}</span>
      </button>

      <AnimatePresence>
        {showGuide && (
          <motion.div
            key="pwa-guide-backdrop"
            variants={modalBackdropVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            onClick={() => setShowGuide(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
          >
            <motion.div
              key="pwa-guide-panel"
              variants={modalDialogVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="pwa-install-guide-title"
              className="w-full max-w-sm rounded-2xl border border-[#E5E5E5] dark:border-[#2E3444] bg-white dark:bg-[#171A23] p-6 shadow-2xl text-[#0D0D0D] dark:text-[#ECECEC]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <img
                    src="/pwa-192x192.png"
                    alt={`${siteName} icon`}
                    className="w-11 h-11 rounded-xl shrink-0 shadow-sm"
                  />
                  <div>
                    <h3
                      id="pwa-install-guide-title"
                      className="font-display text-base font-bold text-[#0D0D0D] dark:text-white"
                    >
                      Install {siteName}
                    </h3>
                    <p className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                      Full-screen mobile &amp; desktop app
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Close install instructions"
                  className="p-1.5 rounded-lg text-[#6B6B6B] hover:bg-[#F3F3F3] dark:hover:bg-[#242836] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isIOS ? (
                <div className="mt-5 space-y-3 text-xs leading-relaxed text-[#3F3F46] dark:text-[#D4D4D8]">
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#1E2230]">
                    <Share className="w-4 h-4 text-[#4F6BFF] shrink-0 mt-0.5" />
                    <p>
                      <strong className="text-[#0D0D0D] dark:text-white">1.</strong> Open this link
                      in <strong>Safari</strong> and tap the <strong>Share</strong> button at the
                      bottom toolbar.
                    </p>
                  </div>
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#1E2230]">
                    <Smartphone className="w-4 h-4 text-[#4F6BFF] shrink-0 mt-0.5" />
                    <p>
                      <strong className="text-[#0D0D0D] dark:text-white">2.</strong> Scroll down
                      and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="mt-5 space-y-3 text-xs leading-relaxed text-[#3F3F46] dark:text-[#D4D4D8]">
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#1E2230]">
                    <MoreVertical className="w-4 h-4 text-[#4F6BFF] shrink-0 mt-0.5" />
                    <p>
                      <strong className="text-[#0D0D0D] dark:text-white">Android Chrome:</strong>{' '}
                      Open your app link directly in Chrome (outside preview), tap the{' '}
                      <strong>⋮ menu</strong> at top-right, then tap{' '}
                      <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                    </p>
                  </div>
                  {!isAndroid && (
                    <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#1E2230]">
                      <Download className="w-4 h-4 text-[#4F6BFF] shrink-0 mt-0.5" />
                      <p>
                        <strong className="text-[#0D0D0D] dark:text-white">Desktop / iPhone:</strong>{' '}
                        On desktop Chrome/Edge click the <strong>Install icon</strong> in the
                        address bar. On iPhone Safari tap <strong>Share → Add to Home Screen</strong>.
                      </p>
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-5 w-full py-2.5 rounded-full bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] text-xs font-semibold hover:opacity-90 transition-opacity"
              >
                Got it
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
