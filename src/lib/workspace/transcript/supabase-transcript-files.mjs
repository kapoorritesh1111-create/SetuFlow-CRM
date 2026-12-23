import {Buffer} from 'node:buffer';
// drive-guru/supabase-transcript-files.mjs
import { createHash as createHash3 } from "node:crypto";

import { createTranscriptDrive } from './drive-guru.mjs';
// drive-guru/supabase-transcript-files.mjs
var bucketName = "setu-workspace-drive-pilot";
var maxBytes = 131072;
var uuid = (x) => typeof x === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
var sha = (x) => createHash3("sha256").update(x).digest("hex");
var time = () => AbortSignal.timeout(8e3);
function shape3(row, s) {
  return !!row && uuid(row.id) && row.organization_id === s.p_org && row.owner_user_id === s.p_owner && (s.p_file === void 0 || s.p_file === row.id) && ["uploading", "ready"].includes(row.status) && Number.isSafeInteger(Number(row.size_bytes)) && Number(row.size_bytes) > 0 && Number(row.size_bytes) <= maxBytes && typeof row.sha256 === "string" && /^[a-f0-9]{64}$/.test(row.sha256);
}
async function download(bucket, path, size, digest) {
  const { data, error } = await bucket.download(path, {}, { cache: "no-store", signal: time() }).asStream();
  if (error || !data) return null;
  const stream = data.getReader(), chunks = [];
  try {
    let total = 0;
    while (true) {
      const { value, done } = await stream.read();
      if (done) break;
      if (!(value instanceof Uint8Array) || value.byteLength > size - total) {
        await stream.cancel();
        return null;
      }
      total += value.byteLength;
      chunks.push(value);
    }
    if (total !== size) return null;
    const bytes = Buffer.concat(chunks, total);
    return sha(bytes) === digest ? bytes : null;
  } catch {
    return null;
  } finally {
    stream.releaseLock();
  }
}
function createSupabaseTranscriptDrive({ admin, gate }) {
  if ((gate?.protectedPreview !== true && gate?.productionMeetVerified !== true) || !uuid(gate.organizationId) || !uuid(gate.ownerId)) return null;
  gate = Object.freeze({ ...gate });
  const bucket = admin.storage.from(bucketName);
  const scope = (org, owner) => org === gate.organizationId && owner === gate.ownerId ? { p_org: org, p_owner: owner } : null;
  const authorize = async (org, owner) => {
    const key = scope(org, owner);
    if (!key) return false;
    if (gate.productionMeetVerified === true) {
      // The additive Drive multi-user migration provisions quota only for
      // current Mail-entitled organizers; no guest ever constructs this gate.
      const quota = await admin.rpc("workspace_drive_ensure_owner_quota", key);
      if (quota.error || quota.data !== true) return false;
    }
    const { data, error } = await admin.rpc("workspace_drive_transcript_owner_ok", key);
    return !error && data === true;
  };
  const objectPath = (row) => row.organization_id + "/" + row.owner_user_id + "/" + row.id;
  const files = {
    async putPrivateIfAbsent(value) {
      const s = scope(value.organizationId, value.organizerId);
      if (!s || !uuid(value.meetingId)) return null;
      const bytes = Buffer.from(value.text, "utf8");
      if (bytes.length < 1 || bytes.length > maxBytes || sha(bytes) !== value.sha256) return null;
      const req = {
        ...s,
        p_key: value.key,
        p_meeting: value.meetingId,
        p_room: value.roomId,
        p_run: value.providerRun,
        p_revision: value.stopRevision,
        p_size: bytes.length,
        p_hash: value.sha256
      };
      const { data: row, error } = await admin.rpc("workspace_drive_transcript_reserve", req);
      if (error || !shape3(row, s) || row.artifact_key !== req.p_key || row.meeting_id !== req.p_meeting || row.room_id !== req.p_room || row.provider_run !== req.p_run || row.stop_revision !== req.p_revision || Number(row.size_bytes) !== req.p_size || row.sha256 !== req.p_hash) return null;
      if (row.status === "uploading") {
        if (!await authorize(value.organizationId, value.organizerId)) return null;
        try {
          await bucket.upload(objectPath(row), bytes, { contentType: "text/plain", upsert: false, cacheControl: "0" });
        } catch {
        }
      }
      if (!await download(bucket, objectPath(row), req.p_size, req.p_hash)) return null;
      if (row.status === "uploading") {
        const { data, error: error2 } = await admin.rpc("workspace_drive_transcript_finalize", { ...s, p_file: row.id, p_hash: req.p_hash });
        if (error2 || data !== true) return null;
      }
      return { objectId: row.id };
    },
    async readPrivate({ organizationId, organizerId, objectId }) {
      const s = scope(organizationId, organizerId);
      if (!s || !uuid(objectId)) return null;
      const req = { ...s, p_file: objectId };
      const { data: row, error } = await admin.rpc("workspace_drive_transcript_read", req);
      if (error || !shape3(row, req) || row.status !== "ready") return null;
      const bytes = await download(bucket, objectPath(row), Number(row.size_bytes), row.sha256);
      if (!bytes) return null;
      const { data: again, error: recheck } = await admin.rpc("workspace_drive_transcript_read", req);
      if (recheck || !shape3(again, req) || again.status !== "ready" || again.sha256 !== row.sha256 || Number(again.size_bytes) !== bytes.length) return null;
      return {
        organizationId,
        organizerId,
        objectId,
        meetingId: row.meeting_id,
        roomId: row.room_id,
        providerRun: row.provider_run,
        stopRevision: row.stop_revision,
        sha256: row.sha256,
        text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        folder: "Meetings",
        kind: "meeting-transcript",
        permission: "owner-only",
        privateNamespace: true
      };
    }
  };
  const drive = createTranscriptDrive({ files, ownerEntitled: authorize, maxEndMs: gate.productionMeetVerified===true?30*60*1000:85e3 });
  return { ...drive, async listPrivate(actor, offset = 0) {
    if (actor?.guest !== false || !Number.isSafeInteger(offset) || offset < 0 || offset > 500) return null;
    const s = scope(actor.organizationId, actor.userId);
    if (!s || !await authorize(actor.organizationId, actor.userId)) return null;
    const { data, error } = await admin.rpc("workspace_drive_transcript_list", { ...s, p_skip: offset });
    return !error && Array.isArray(data) && await authorize(actor.organizationId, actor.userId) ? data.filter((x) => uuid(x.id) && uuid(x.meeting_id)).map((x) => ({
      id: x.id,
      meetingId: x.meeting_id,
      sizeBytes: x.size_bytes,
      createdAt: x.created_at,
      folder: "Meetings",
      permission: "owner-only"
    })) : null;
  } };
}


export { createSupabaseTranscriptDrive };

