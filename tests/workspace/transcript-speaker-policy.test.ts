import assert from 'node:assert/strict';
import test from 'node:test';
import { eligibleTranscriptSources } from '../../src/lib/workspace/meet-recovery/transcript-speaker-policy';
const organizer={participantId:'host',role:'organizer' as const,eligibleSinceMs:100,consent:'acknowledged' as const,
  currentPublicationId:'host-mic',currentEpoch:1,muted:false};
const guest={participantId:'guest',role:'guest' as const,eligibleSinceMs:500,consent:'acknowledged' as const,
  currentPublicationId:'guest-mic',currentEpoch:2,muted:false};
const hostAudio={participantId:'host',publicationId:'host-mic',epoch:1,firstCapturedAtMs:200,lastCapturedAtMs:300,hasSpeech:true,trustedCaptureTime:true};
const guestAudio={participantId:'guest',publicationId:'guest-mic',epoch:2,firstCapturedAtMs:600,lastCapturedAtMs:700,hasSpeech:true,trustedCaptureTime:true};
const window={startMs:100,endMs:1000};

test('host-only speech remains eligible with silent, muted, unacknowledged or absent guest audio',()=>{
 for(const g of [guest,{...guest,muted:true},{...guest,consent:'pending' as const,eligibleSinceMs:null}]){
  assert.deepEqual(eligibleTranscriptSources([organizer,g],[hostAudio],window),[hostAudio]);
  assert.deepEqual(eligibleTranscriptSources([organizer,g],[hostAudio,{...guestAudio,hasSpeech:false}],window),[hostAudio]);
 }
});
test('include the guest only for verified speech after their own acknowledgment',()=>{
 assert.deepEqual(eligibleTranscriptSources([organizer,guest],[hostAudio,guestAudio],window),[hostAudio,guestAudio]);
 for(const unsafe of [{...guestAudio,firstCapturedAtMs:499},{...guestAudio,epoch:1},{...guestAudio,trustedCaptureTime:false}]){
  assert.deepEqual(eligibleTranscriptSources([organizer,guest],[hostAudio,unsafe],window),[hostAudio]);
 }
 assert.deepEqual(eligibleTranscriptSources([organizer,{...guest,consent:'revoked'}],[hostAudio,guestAudio],window),[hostAudio]);
});
test('an entirely silent meeting has no fabricated transcript input',()=>{
 assert.deepEqual(eligibleTranscriptSources([organizer,guest],[{...hostAudio,hasSpeech:false}],window),[]);
});
