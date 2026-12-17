// drive-guru/transcript-owner-http.mjs
var privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" };
var no = () => new Response(null, { status: 404, headers: privateHeaders });
var result = (data) => data ? Response.json(data, { headers: privateHeaders }) : no();
var uuid2 = (x) => typeof x === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
var shape4 = (x, keys2) => x && typeof x === "object" && !Array.isArray(x) && Object.keys(x).length === keys2.length && keys2.every((k) => Object.hasOwn(x, k));
async function readBody(req) {
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json" || !req.body) return null;
  const stream = req.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await stream.read();
      if (done) break;
      size += value.length;
      if (size > 1024) {
        await stream.cancel();
        return null;
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  } finally {
    stream.releaseLock();
  }
}
function createTranscriptOwnerRoute({ loadOwner, drive, guru, expectedOrigin }) {
  return async (req) => {
    try {
      if (req.method !== "POST" || new URL(req.url).origin !== expectedOrigin || req.headers.get("origin") !== expectedOrigin || req.headers.get("sec-fetch-site") !== "same-origin") return no();
      const group = await loadOwner(req);
      if (group?.guest !== false || !uuid2(group.organizationId) || !uuid2(group.userId)) return no();
      const params = await readBody(req);
      if (params?.action === "list" && shape4(params, ["action", "offset"]) && Number.isSafeInteger(params.offset))
        return result(await drive.listPrivate(group, params.offset));
      if (!uuid2(params?.objectId)) return no();
      if (params.action === "reopen" && shape4(params, ["action", "objectId"])) {
        const saved = await drive.reopen(group, params.objectId);
        return saved ? result({ id: saved.row.objectId, timing: "estimated", lines: saved.body.lines }) : no();
      }
      if (params.action === "guru-draft" && shape4(params, ["action", "objectId", "mode"]) && ["analysis", "summary"].includes(params.mode))
        return result(await guru(group, params.objectId, params.mode));
      return no();
    } catch {
      return no();
    }
  };
}


export { createTranscriptOwnerRoute };

