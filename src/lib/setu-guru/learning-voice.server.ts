import { createHash } from 'node:crypto';

export const GURU_VOICE_MAX_BYTES = 3 * 1024 * 1024;
const MAX_REQUEST_BYTES = GURU_VOICE_MAX_BYTES + 16 * 1024;
const MAX_TRANSCRIPT_LENGTH = 12_000;
const TRANSCRIPTION_URL = 'https://api.openai.com/v1/audio/transcriptions';

export class GuruVoiceFailure extends Error {
  constructor(readonly status: number, message: string, readonly retryAfter?: string) {
    super(message);
  }
}

type AudioFormat = {
  extension: string;
  mime: string;
  accepted: readonly string[];
  signature: (bytes: Uint8Array) => boolean;
};

function bytesAt(bytes: Uint8Array, prefix: readonly number[], index = 0) {
  return bytes.length >= index + prefix.length && prefix.every((value, position) => bytes[index + position] === value);
}

function asciiAt(bytes: Uint8Array, text: string, index = 0) {
  return bytesAt(bytes, Array.from(text, char => char.charCodeAt(0)), index);
}

const formats: AudioFormat[] = [
  { extension:'webm', mime:'audio/webm', accepted:['audio/webm','video/webm'], signature:b=>bytesAt(b,[0x1a,0x45,0xdf,0xa3]) },
  { extension:'mp4', mime:'audio/mp4', accepted:['audio/mp4','video/mp4','audio/m4a','audio/x-m4a'], signature:b=>asciiAt(b,'ftyp',4) },
  { extension:'ogg', mime:'audio/ogg', accepted:['audio/ogg','application/ogg'], signature:b=>asciiAt(b,'OggS') },
  { extension:'wav', mime:'audio/wav', accepted:['audio/wav','audio/wave','audio/x-wav','audio/vnd.wave'], signature:b=>asciiAt(b,'RIFF')&&asciiAt(b,'WAVE',8) },
  { extension:'mp3', mime:'audio/mpeg', accepted:['audio/mpeg','audio/mp3'], signature:b=>asciiAt(b,'ID3')||(b[0]===0xff&&(b[1]&0xe6)===0xe2) },
  { extension:'flac', mime:'audio/flac', accepted:['audio/flac','audio/x-flac'], signature:b=>asciiAt(b,'fLaC') },
];

export type GuruVoiceAudio = {
  buffer: ArrayBuffer;
  bytes: Uint8Array;
  extension: string;
  mime: string;
};

async function boundedBody(request: Request) {
  const declared = request.headers.get('content-length');
  if (declared && (!/^\d+$/.test(declared) || Number(declared)> MAX_REQUEST_BYTES)) {
    throw new GuruVoiceFailure(413,'Choose an audio file no larger than 3 MB.');
  }
  if (request.headers.get('content-encoding') && request.headers.get('content-encoding') !== 'identity') {
    throw new GuruVoiceFailure(415,'Upload the original audio file without compression.');
  }
  if (!request.body) throw new GuruVoiceFailure(400,'Choose an audio recording.');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let complete = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GuruVoiceFailure(408,'The audio upload timed out. Try a shorter recording.')),12_000);
  });
  const read = async () => {
    while (true) {
      const { done,value } = await reader.read();
      if (done) { complete = true; break; }
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) throw new GuruVoiceFailure(413,'Choose an audio file no larger than 3 MB.');
      chunks.push(value);
    }
  };
  try {
    await Promise.race([read(),timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    if (!complete) void reader.cancel().catch(()=>undefined);
  }
  const all = new Uint8Array(total);
  let offset=0;
  for (const chunk of chunks) { all.set(chunk,offset); offset+=chunk.byteLength; }
  return all;
}

export async function readGuruVoiceUpload(request: Request): Promise<GuruVoiceAudio> {
  const contentType = request.headers.get('content-type');
  if (!contentType || !/^multipart\/form-data\s*;/i.test(contentType)) {
    throw new GuruVoiceFailure(415,'Upload the voice note as a form attachment.');
  }
  const bytes = await boundedBody(request);
  const form = await new Response(bytes,{headers:{'content-type':contentType}}).formData().catch(()=>null);
  if (!form) throw new GuruVoiceFailure(400,'Could not read the voice-note upload.');
  const consent = form.getAll('consent');
  if (consent.length !== 1 || consent[0] !== 'true') {
    throw new GuruVoiceFailure(400,'Confirm that OpenAI can transcribe this recording.');
  }
  const files = form.getAll('audio');
  const file = files[0];
  if (files.length !== 1 || typeof file === 'string' || !file || file.size < 12) {
    throw new GuruVoiceFailure(400,'Choose one non-empty audio recording.');
  }
  if (file.size > GURU_VOICE_MAX_BYTES) throw new GuruVoiceFailure(413,'Choose an audio file no larger than 3 MB.');
  const buffer = await file.arrayBuffer();
  const audio = new Uint8Array(buffer);
  const type = file.type.toLowerCase().split(';',1)[0].trim();
  const format = formats.find(candidate => candidate.signature(audio) &&
    (!type || type === 'application/octet-stream' || candidate.accepted.includes(type)));
  if (!format) throw new GuruVoiceFailure(415,'Use a WebM, MP4/M4A, Ogg, MP3, WAV or FLAC audio recording.');
  return {buffer,bytes:audio,extension:format.extension,mime:format.mime};
}

export function fingerprintGuruVoice(userId:string,audio:GuruVoiceAudio) {
  // Key this to the uploader so no other user can probe duplicate activity.
  return createHash('sha256').update('guru-voice-v1:').update(userId).update(':').update(audio.bytes).digest('hex');
}

export async function transcribeGuruVoice(audio:GuruVoiceAudio,apiKey:string, fetcher:typeof fetch=fetch):Promise<string> {
  const body=new FormData();
  // Do not send the user's original filename (which can contain identifying data).
  body.set('file',new Blob([audio.buffer],{type:audio.mime}),'guru-voice.'+audio.extension);
  body.set('model','gpt-transcribe');
  let response: Response;
  try {
    response=await fetcher(TRANSCRIPTION_URL,{
      method:'POST', body,
      headers:{Authorization:'Bearer '+apiKey},
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(25_000),
    });
  } catch {
    throw new GuruVoiceFailure(502,'Voice transcription is temporarily unavailable. You can type the lesson instead.');
  }
  if (!response.ok) {
    void response.body?.cancel().catch(()=>undefined);
    if (response.status===400 || response.status===415 || response.status===422) {
      throw new GuruVoiceFailure(422,'The recording could not be transcribed. Try a short, clear recording.');
    }
    throw new GuruVoiceFailure(502,'Voice transcription is temporarily unavailable. You can type the lesson instead.');
  }
  const data: unknown=await response.json().catch(()=>null);
  const transcript=data && typeof data==='object' && 'text' in data && typeof data.text==='string'
    ? data.text.trim()
    : '';
  if (!transcript) throw new GuruVoiceFailure(422,'No speech was detected. Try another recording or type the lesson.');
  if (transcript.length>MAX_TRANSCRIPT_LENGTH) throw new GuruVoiceFailure(422,'The transcript is too long to review. Try a shorter recording.');
  return transcript;
}
