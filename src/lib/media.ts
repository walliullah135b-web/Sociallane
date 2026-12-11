import { Readable } from "node:stream";
import { NextResponse, type NextRequest } from "next/server";
import { storage } from "./storage";

/** Serves a stored object with HTTP Range support (needed for video seeking). */
export async function serveObject(req: NextRequest, key: string, contentType: string, opts: { cacheSeconds?: number; downloadName?: string } = {}) {
  const head = await storage().head(key);
  if (!head) return new NextResponse("Not found", { status: 404 });
  const size = head.size;
  const range = req.headers.get("range");
  const headers: Record<string, string> = {
    "content-type": contentType,
    "accept-ranges": "bytes",
    "cache-control": `private, max-age=${opts.cacheSeconds ?? 0}`,
    "x-content-type-options": "nosniff",
    "content-disposition": opts.downloadName
      ? `attachment; filename="${opts.downloadName.replace(/[^\w.\- ]+/g, "_")}"; filename*=UTF-8''${encodeURIComponent(opts.downloadName)}`
      : "inline",
  };
  const m = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) return new NextResponse(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    const stream = await storage().readStream(key, { start, end });
    return new NextResponse(Readable.toWeb(stream as Readable) as ReadableStream, {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) },
    });
  }
  const stream = await storage().readStream(key);
  return new NextResponse(Readable.toWeb(stream as Readable) as ReadableStream, { status: 200, headers: { ...headers, "content-length": String(size) } });
}

/** For S3 storage, redirect to a short-lived signed URL instead of proxying bytes. */
export async function redirectOrServe(req: NextRequest, key: string, contentType: string, cacheSeconds = 0, downloadName?: string) {
  if (storage().kind === "s3") {
    const url = await storage().readUrl(key, 3600, { contentType });
    return NextResponse.redirect(url, { status: 302, headers: { "cache-control": "private, max-age=300" } });
  }
  return serveObject(req, key, contentType, { cacheSeconds, downloadName });
}
