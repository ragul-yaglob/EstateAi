import { NextRequest, NextResponse } from "next/server";
import {
  previewUnsubscribeToken,
  processSignedUnsubscribeToken,
} from "@/server/services/email.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { ServiceError } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderHtmlPage(params: {
  title: string;
  heading: string;
  bodyHtml: string;
  status?: number;
}) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(params.title)}</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; }
    .wrap { max-width: 480px; margin: 48px auto; padding: 24px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 6px; }
    .eyebrow { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; color: #64748b; }
    h1 { margin: 8px 0 12px; font-size: 18px; font-weight: 600; color: #0f172a; }
    p { margin: 0 0 16px; font-size: 13px; line-height: 1.55; color: #334155; }
    .meta { margin: 0 0 16px; padding: 10px 12px; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 4px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #0f172a; word-break: break-all; }
    .btn { display: inline-block; padding: 10px 16px; background: #1d4ed8; color: #ffffff; border: 0; border-radius: 4px; font-size: 13px; font-weight: 500; cursor: pointer; }
    .btn:hover { background: #1e40af; }
    .badge { display: inline-block; padding: 4px 8px; border-radius: 4px; font-size: 12px; font-weight: 500; background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; }
    .err { padding: 10px 12px; border-radius: 4px; font-size: 13px; background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
  </style>
</head>
<body>
  <main class="wrap">
    <div class="eyebrow">Email Preference Center</div>
    <h1>${escapeHtml(params.heading)}</h1>
    ${params.bodyHtml}
  </main>
</body>
</html>`;

  return new NextResponse(html, {
    status: params.status ?? 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function prefersJsonResponse(request: NextRequest): boolean {
  const format = request.nextUrl.searchParams.get("format");
  if (format === "json") return true;
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("application/json") && !accept.includes("text/html");
}

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const wantJson = prefersJsonResponse(request);

  try {
    const preview = await previewUnsubscribeToken(token);
    if (wantJson) {
      return apiSuccess(preview, { requestId: meta.requestId });
    }

    if (preview.alreadyUnsubscribed) {
      return renderHtmlPage({
        title: "Already Unsubscribed",
        heading: "You are already unsubscribed",
        bodyHtml: `<p>The email address below is already opted out from automated emails sent by <strong>${escapeHtml(preview.companyName)}</strong>.</p>
          <div class="meta">${escapeHtml(preview.email)}</div>
          <span class="badge">Unsubscribed</span>`,
      });
    }

    return renderHtmlPage({
      title: "Confirm Unsubscribe",
      heading: `Unsubscribe from ${preview.companyName}?`,
      bodyHtml: `<p>To avoid accidental opt-outs from automated security scanners, please confirm that you wish to stop receiving property emails from <strong>${escapeHtml(preview.companyName)}</strong>.</p>
        <div class="meta">${escapeHtml(preview.email)}</div>
        <form method="POST" action="/api/v1/email/unsubscribe">
          <input type="hidden" name="token" value="${escapeHtml(token)}" />
          <button type="submit" class="btn">Confirm Unsubscribe</button>
        </form>`,
    });
  } catch (error) {
    if (wantJson) {
      return handleApiError(error, meta.requestId);
    }
    const status = error instanceof ServiceError ? error.statusCode : 400;
    const message =
      error instanceof ServiceError ? error.message : "Invalid or expired unsubscribe link.";
    return renderHtmlPage({
      title: "Invalid Unsubscribe Link",
      heading: "Unable to verify unsubscribe link",
      bodyHtml: `<div class="err">${escapeHtml(message)}</div>`,
      status,
    });
  }
}

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  const contentType = request.headers.get("content-type") ?? "";
  const accept = request.headers.get("accept") ?? "";
  const queryToken = request.nextUrl.searchParams.get("token");

  let bodyToken: string | null = null;
  let isOneClick = false;

  try {
    if (contentType.includes("application/json")) {
      const parsed = (await request.json().catch(() => ({}))) as { token?: unknown };
      if (typeof parsed.token === "string") {
        bodyToken = parsed.token;
      }
    } else if (contentType.includes("application/x-www-form-urlencoded")) {
      const rawText = await request.text();
      const params = new URLSearchParams(rawText);
      const t = params.get("token");
      if (t) bodyToken = t;
      if (params.get("List-Unsubscribe") === "One-Click") {
        isOneClick = true;
      }
    }

    const token = (queryToken || bodyToken || "").trim();
    const via = isOneClick
      ? "one_click_post"
      : bodyToken && !queryToken
        ? "confirmation_page"
        : "one_click_post";

    const result = await processSignedUnsubscribeToken(token, meta.ipAddress, via);

    // Return HTML when submitted directly via browser confirmation form (not One-Click or API JSON client)
    if (!isOneClick && accept.includes("text/html")) {
      return renderHtmlPage({
        title: "Unsubscribed Successfully",
        heading: "Unsubscribed from email updates",
        bodyHtml: `<p>Your address has been removed from future automated emails and added to <strong>${escapeHtml(result.companyName)}</strong>'s suppression list.</p>
          <div class="meta">${escapeHtml(result.email)}</div>
          <span class="badge">${result.alreadyUnsubscribed ? "Already Unsubscribed" : "Unsubscribe Confirmed"}</span>`,
      });
    }

    return apiSuccess(result, { requestId: meta.requestId });
  } catch (error) {
    if (!isOneClick && accept.includes("text/html")) {
      const status = error instanceof ServiceError ? error.statusCode : 400;
      const message =
        error instanceof ServiceError ? error.message : "Invalid or tampered unsubscribe token.";
      return renderHtmlPage({
        title: "Unsubscribe Failed",
        heading: "Unable to process unsubscribe",
        bodyHtml: `<div class="err">${escapeHtml(message)}</div>`,
        status,
      });
    }
    return handleApiError(error, meta.requestId);
  }
}
