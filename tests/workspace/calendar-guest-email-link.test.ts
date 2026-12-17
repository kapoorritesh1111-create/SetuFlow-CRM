import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarGuestEmailLink, calendarGuestEmailLinkWithShare, guestPreviewShare } from '../../src/lib/calendar/calendar-guest-email-link';

const event='218d02f8-741f-40f6-9d1c-d52b76cb3733';
const origin='https://synthetic-meet.example';
const join=origin+'/join/'+event;
const fragment='#invite='+'a'.repeat(43);
const query='?_vercel_share='+'b'.repeat(24);

test('scoped Calendar link preserves only the verified guest path, share and invitation fragment',()=>{
  const end=Date.now()+120000;
  const share=guestPreviewShare(join+query,origin,event,end,end+30000);
  assert(share);
  assert.equal(calendarGuestEmailLinkWithShare(join+fragment,origin,event,share),join+query+fragment);
  assert.equal(share.hash,'');
  assert.equal(calendarGuestEmailLink(join+'?extra=1'+fragment,origin,event),null);
});

test('expired, overlong and mismatched guest shares fail closed',()=>{
  const end=Date.now()+120000;
  assert.equal(guestPreviewShare(join+query,origin,event,end,end-1),null);
  assert.equal(guestPreviewShare(join+query,origin,event,end,end+300001),null);
  assert.equal(guestPreviewShare(join+query,origin,event,Date.now()-2000,Date.now()-1000),null);
  assert.equal(guestPreviewShare(origin+'/mail'+query,origin,event,end,end),null);
});

test('a mutated share URL cannot travel through the Calendar link composer',()=>{
  for(const suffix of [
    query+'&_vercel_share='+'c'.repeat(24),
    query+'&extra=1',
    query+'#old',
    '?wrong='+'b'.repeat(24),
    '',
  ]){
    assert.equal(calendarGuestEmailLinkWithShare(join+fragment,origin,event,new URL(join+suffix)),null);
  }
  assert.equal(calendarGuestEmailLinkWithShare(join+fragment,origin,event,
    new URL(join.replace('https://','https://user@')+query)),null);
});
