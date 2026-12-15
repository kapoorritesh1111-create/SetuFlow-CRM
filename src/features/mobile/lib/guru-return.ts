const entryKey = 'setuflow:mobile-guru-entry';
const guruPath = '/mobile/guru';

type GuruHistory = {
  history: Pick<History, 'length'>;
  location: Pick<Location, 'pathname' | 'search'>;
  sessionStorage: Pick<Storage, 'getItem' | 'setItem'>;
};

export function profileGuruHref(browser: GuruHistory, entryId: string): string {
  try {
    browser.sessionStorage.setItem(entryKey, entryId);
    return `${guruPath}?fromProfile=${encodeURIComponent(entryId)}`;
  } catch {
    return guruPath;
  }
}

// Only go back for a Guru entry opened from the signed-in profile in this tab.
// A direct or expired link must not send people to another site or old screen.
export function canCloseGuruToPreviousScreen(browser: GuruHistory): boolean {
  const entryId = new URLSearchParams(browser.location.search).get('fromProfile');
  if (!entryId || browser.location.pathname !== guruPath || browser.history.length < 2) return false;
  try {
    return browser.sessionStorage.getItem(entryKey) === entryId;
  } catch {
    return false;
  }
}
