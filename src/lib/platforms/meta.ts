import { authError, permanent, rateLimited, transient } from "../publishing/errors";
import type { Classifier } from "./http";

/**
 * Meta Graph API error classification (Facebook + Instagram).
 * https://developers.facebook.com/docs/graph-api/guides/error-handling
 */
export const metaClassify =
  (label: string): Classifier =>
  (status, data) => {
    const e = data?.error;
    if (!e) return null;
    const code = Number(e.code);
    const sub = e.error_subcode ? ` (subcode ${e.error_subcode})` : "";
    const msg = `${label}: ${e.error_user_msg ?? e.message ?? `HTTP ${status}`}${sub}`;
    const tag = `meta_${code}${e.error_subcode ? `_${e.error_subcode}` : ""}`;
    if (code === 190 || code === 102 || code === 463 || code === 467) return authError(msg, tag);
    if ([4, 17, 32, 341, 368, 613, 80001, 80002, 80004, 9007].includes(code)) return rateLimited(msg, 3600, tag);
    if (code === 1 || code === 2 || e.is_transient) return transient(msg, tag);
    if (code === 10 || code === 200 || (code >= 200 && code < 300))
      return permanent(`${msg}. The app may be missing a permission or App Review approval.`, tag);
    return permanent(msg, tag);
  };

export const graphVersion = () => process.env.META_GRAPH_VERSION || "v26.0";
