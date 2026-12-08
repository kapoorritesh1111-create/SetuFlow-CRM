import { NextResponse } from 'next/server';
import { getGuruLearningAccess, GURU_STARK_ORG, guruRequestOriginOk } from '@/lib/setu-guru/learning-access.server';
import { fingerprintGuruVoice, GuruVoiceFailure, readGuruVoiceUpload, transcribeGuruVoice } from '@/lib/setu-guru/learning-voice.server';

export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=45;

function reply(body: {transcript:string}|{error:string},status=200,retryAfter?:string) {
  return NextResponse.json(body,{
    status,
    headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...(retryAfter?{'Retry-After':retryAfter}:{})},
  });
}

export async function POST(request:Request) {
  if (!guruRequestOriginOk(request) || request.headers.get('sec-fetch-site')==='cross-site') {
    return reply({error:'Use the Setu Guru workspace to transcribe a recording.'},403);
  }
  try {
    const scope=await getGuruLearningAccess();
    if (scope?.organizationId!==GURU_STARK_ORG || !scope.canPublish) return reply({error:'Private voice teaching is available to authorized Stark Packmate reviewers.'},403);
    const apiKey=process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) return reply({error:'Voice transcription is not configured. You can type the lesson instead.'},503);
    const audio=await readGuruVoiceUpload(request);
    // Service-role only. The database independently verifies active Stark membership.
    // This reserves an attempt before calling the paid service, including on error.
    const {data,error}=await (scope.service as unknown as {rpc: (name:string,args:Record<string,string>)=>Promise<{data:unknown,error:unknown}>})
      .rpc('reserve_stark_guru_voice_attempt',{
        p_organization_id:scope.organizationId,
        p_user_id:scope.userId,
        p_audio_hash:fingerprintGuruVoice(scope.userId,audio),
      });
    if (error || !['reserved','duplicate','limited','not_allowed'].includes(String(data))) {
      return reply({error:'Voice transcription is temporarily unavailable. You can type the lesson instead.'},503);
    }
    if (data==='not_allowed') return reply({error:'Your Stark Packmate access could not be verified.'},403);
    if (data==='duplicate') return reply({error:'This recording was just submitted. Wait 90 seconds before retrying.'},409,'90');
    if (data==='limited') return reply({error:'The daily voice transcription limit was reached. You can type the lesson instead.'},429);
    const transcript=await transcribeGuruVoice(audio,apiKey);
    // No transcript publication, audio storage, learning event, or public URL.
    return reply({transcript});
  } catch (error) {
    if (error instanceof GuruVoiceFailure) return reply({error:error.message},error.status,error.retryAfter);
    return reply({error:'Could not process the recording. Please try again or type the lesson.'},503);
  }
}
