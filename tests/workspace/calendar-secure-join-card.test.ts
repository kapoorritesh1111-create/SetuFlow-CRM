import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeGuestEmailJoinLink} from '../../src/lib/calendar/calendar-guest-email-link';
import {buildIcs} from '../../src/lib/calendar/ics';
import {parseIncomingMailInvite,incomingInviteCardHtml} from '../../src/lib/calendar/incoming-mail-invite';
const id='8a9e0841-f90a-4a5d-8bba-a1f986720641';
const legacy='https://setu-meet-guest.vercel.app',brand='https://meet.setuflowcrm.com';
const email='guest@example.test', pass='A'.repeat(43);
test('promoted invite card retains authenticated mailbox private CTA but imported ICS stays non-secret',()=>{
 for(const origin of [legacy,brand]){
  const bare=origin+'/join/'+id;
  const privateJoinUrl=bare+'#invite='+pass;
  const ics=buildIcs({uid:id,title:'Fixture',startsAt:'2030-01-01T10:00:00Z',endsAt:'2030-01-01T10:30:00Z',timezone:'UTC',organizerName:'Fixture',organizerEmail:'test@example.test',attendees:[{email}],meetingUrl:bare});
  const invite=parseIncomingMailInvite(ics)!;
  assert.equal(invite.meetingUrl,bare);
  assert.ok(!JSON.stringify(invite).includes(pass));
  const direct=nativeGuestEmailJoinLink(invite,email,'<a href="'+privateJoinUrl+'">Join meeting</a>');
  assert.equal(direct,privateJoinUrl);
  assert.ok(incomingInviteCardHtml({invite,messageId:id,attachmentId:id,mailboxId:id,mailboxAddress:email,privateJoinUrl:direct}).includes('href="'+privateJoinUrl+'"'));
  assert.equal(nativeGuestEmailJoinLink(invite,'another@example.test','<a href="'+privateJoinUrl+'">Join</a>'),null);
  assert.equal(nativeGuestEmailJoinLink(invite,email,'<a href="https://evil.invalid/join/'+id+'#invite='+pass+'">Join</a>'),null);
  assert.equal(nativeGuestEmailJoinLink(invite,email,'<a href="'+privateJoinUrl+'">Join</a><a href="'+bare+'#invite='+'B'.repeat(43)+'">Other</a>'),null);
  assert.equal(nativeGuestEmailJoinLink({...invite,method:'CANCEL'},email,'<a href="'+privateJoinUrl+'">Join</a>'),null);
 }
});
