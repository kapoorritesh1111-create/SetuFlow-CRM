import assert from 'node:assert/strict';
import {test} from 'node:test';
import {MEETING_START_OPTIONS,MEETING_DURATIONS,nextMeetingSlot,resolveMeetingTime} from '../../src/lib/calendar/meeting-time-picker';
import {ensureScheduledMeetingVisible,focusedCalendarUrl,readScheduledMeetingFocus} from '../../src/lib/calendar/meeting-scheduled-refresh';

test('quarter-hour options and default next slot follow selected wall clock, including midnight',()=>{
 assert.equal(MEETING_START_OPTIONS.length,96);
 assert.equal(MEETING_START_OPTIONS[0].value,'00:00');
 assert.equal(MEETING_START_OPTIONS.at(-1)?.value,'23:45');
 assert.ok(MEETING_DURATIONS.includes(30));
 assert.equal(nextMeetingSlot(new Date('2026-12-26T22:37:00Z'),'Asia/Tbilisi'),'2026-12-27T02:45');
 assert.equal(nextMeetingSlot(new Date('2026-12-27T19:58:00Z'),'Asia/Tbilisi'),'2026-12-28T00:00');
 assert.equal(nextMeetingSlot(new Date('2026-12-26T22:37:00Z'),'Asia/Kathmandu'),'2026-12-27T04:30');
 const range=resolveMeetingTime('2026-12-27T23:45',30,'Asia/Tbilisi');
 assert.equal(range?.localEndsAt,'2026-12-28T00:15');
 assert.equal(range?.start.toISOString(),'2026-12-27T19:45:00.000Z');
 assert.equal(range?.end.toISOString(),'2026-12-27T20:15:00.000Z');
});

test('spring gap and repeated fall-hour endpoints cannot silently shift an instant',()=>{
 assert.equal(resolveMeetingTime('2027-03-14T02:15',30,'America/New_York'),null);
 const crossing=resolveMeetingTime('2027-03-14T01:45',30,'America/New_York');
 assert.equal(crossing?.localEndsAt,'2027-03-14T03:15');
 assert.equal(+crossing!.end-+crossing!.start,30*60000);
 assert.equal(resolveMeetingTime('2027-11-07T01:15',30,'America/New_York'),null);
 assert.equal(resolveMeetingTime('2027-11-07T00:45',30,'America/New_York'),null);
 assert.ok(resolveMeetingTime('2027-11-07T02:15',30,'America/New_York'));
 assert.equal(resolveMeetingTime('2027-04-04T01:45',30,'Australia/Lord_Howe'),null);
 assert.equal(resolveMeetingTime('2027-03-14T01:45',241,'America/New_York'),null);
});

test('post-save calendar refresh uses exact ID, no extra fetch if already loaded, and one narrow GET if outside window',async()=>{
 const focus=readScheduledMeetingFocus({eventId:'test-event',startsAt:'2026-12-27T19:45:00Z',endsAt:'2026-12-27T20:15:00Z'})!;
 assert.ok(focus);assert.equal(readScheduledMeetingFocus({...focus,startsAt:'invalid'}),null);
 let calls=0;
 const mocked=async(input:RequestInfo|URL,init?:RequestInit)=>{
   calls++;assert.equal(input,focusedCalendarUrl(focus));assert.equal(init?.cache,'no-store');assert.equal(init?.method,undefined);
   return Response.json({events:[{id:'not-target'},{id:'test-event'}]});
 };
 assert.deepEqual(await ensureScheduledMeetingVisible([{id:'test-event'}],focus,mocked as typeof fetch),[{id:'test-event'}]);assert.equal(calls,0);
 assert.deepEqual(await ensureScheduledMeetingVisible([{id:'earlier'}],focus,mocked as typeof fetch),[{id:'earlier'},{id:'test-event'}]);assert.equal(calls,1);
});
