import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarEventDateKey, calendarSlotInstant, calendarTimeZoneOptions, nominalDateInZone, nominalDateKey, roundCalendarInstant, safeCalendarTimeZone, wallMinutes } from '../../src/lib/calendar/display-timezone';
import { dateTimeLocalValue } from '../../src/lib/calendar/recurrence';

test('full list and no Intl.supportedValuesOf fallback both include Tbilisi, UTC, saved aliases, and common zones',()=>{
  for(const supported of [null,()=>{throw Error('old browser')},()=>['America/New_York']]) {
    const zones=calendarTimeZoneOptions('US/Eastern','Europe/London',supported);
    assert.ok(zones.includes('Asia/Tbilisi'));assert.ok(zones.includes('UTC'));assert.ok(zones.includes('US/Eastern'));assert.ok(zones.includes('Europe/London'));
    assert.equal(new Set(zones).size,zones.length);
  }
  assert.ok(calendarTimeZoneOptions('Asia/Tbilisi','America/New_York').length>300);
  assert.equal(safeCalendarTimeZone('invalid','Asia/Tbilisi'),'Asia/Tbilisi');
});

test('selected-zone today and wall-clock grid stay correct across date boundaries and DST',()=>{
  const now=new Date('2026-12-26T22:37:00Z');
  assert.equal(nominalDateKey(nominalDateInZone(now,'Asia/Tbilisi')),'2026-12-27');
  assert.equal(nominalDateKey(nominalDateInZone(now,'America/New_York')),'2026-12-26');
  assert.equal(wallMinutes(now,'Asia/Tbilisi'),157);
  assert.equal(calendarSlotInstant(nominalDateInZone(now,'Asia/Tbilisi'),600,'Asia/Tbilisi')?.toISOString(),'2026-12-27T06:00:00.000Z');
  const spring=new Date(2027,2,14,12);
  assert.equal(calendarSlotInstant(spring,150,'America/New_York'),null);
  assert.equal(calendarSlotInstant(spring,210,'America/New_York')?.toISOString(),'2027-03-14T07:30:00.000Z');
  assert.equal(dateTimeLocalValue(roundCalendarInstant(new Date('2026-12-26T22:37:00Z'),'Asia/Kathmandu'),'Asia/Kathmandu'),'2026-12-27T04:30');
});

test('timed event groups by display zone; all-day retains original calendar date',()=>{
  const event={starts_at:'2026-12-26T22:37:00Z',timezone:'America/New_York'};
  assert.equal(calendarEventDateKey(event,'Asia/Tbilisi'),'2026-12-27');
  assert.equal(calendarEventDateKey({...event,is_all_day:true},'Asia/Tbilisi'),'2026-12-26');
});
