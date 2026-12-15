import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canCloseGuruToPreviousScreen, profileGuruHref } from '../src/features/mobile/lib/guru-return';

function browser(pathname = '/mobile/guru', search = '', length = 2) {
  const values = new Map<string, string>();
  return { location: {pathname, search}, history: {length}, sessionStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  } };
}

test('profile entry goes back in the same tab, leaving browser filters and position to history', () => {
  const sameTab = browser();
  const href = profileGuruHref(sameTab, 'entry-one');
  assert.equal(href, '/mobile/guru?fromProfile=entry-one');
  sameTab.location.search = href.slice(href.indexOf('?'));
  assert.equal(canCloseGuruToPreviousScreen(sameTab), true);
  assert.equal(canCloseGuruToPreviousScreen(browser('/mobile/guru', sameTab.location.search)), false);
  profileGuruHref(sameTab, 'entry-two');
  assert.equal(canCloseGuruToPreviousScreen(sameTab), false, 'superseded entry cannot go back');
});

test('direct opens, missing history, and blocked storage fall back to Mobile Home', () => {
  assert.equal(canCloseGuruToPreviousScreen(browser()), false);
  const noHistory = browser('/mobile/guru', '?fromProfile=token', 1);
  profileGuruHref(noHistory, 'token');
  assert.equal(canCloseGuruToPreviousScreen(noHistory), false);
  const blocked = browser('/mobile/guru', '?fromProfile=token');
  blocked.sessionStorage.getItem = () => { throw Error('blocked'); };
  blocked.sessionStorage.setItem = () => { throw Error('blocked'); };
  assert.equal(profileGuruHref(blocked, 'token'), '/mobile/guru');
  assert.equal(canCloseGuruToPreviousScreen(blocked), false);
});
