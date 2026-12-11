"use client";
import { useState } from "react";
import { Button, Card, Textarea } from "./ui";
import { PlatformIcon } from "./platform";

const X_LIMIT = 280;

/**
 * Free, manual alternative to the paid X API. It uses X's official "Web Intent"
 * (https://developer.x.com/en/docs/x-for-websites/tweet-button/guides/web-intent):
 * X opens its own compose window with the text filled in, and the user attaches
 * the video and presses Post themselves. SocialLane cannot attach the video,
 * publish, or confirm that a post was made this way, and does not claim to.
 */
export function ShareOnX({ videoId, defaultText }: { videoId: string; defaultText: string }) {
  const [text, setText] = useState(defaultText.slice(0, X_LIMIT));
  const open = () => {
    const url = `https://x.com/intent/tweet?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };
  return (
    <Card title={<span className="inline-flex items-center gap-2"><PlatformIcon platform="X" />Share on X manually</span>}>
      <p className="text-sm muted">
        Free option: X charges for automatic posting through its API. Here you download the video, open X with your text filled in, attach the video
        there and post it yourself. SocialLane can't confirm these posts and doesn't track them.
      </p>
      <div className="mt-3">
        <Textarea aria-label="Text for X" rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={X_LIMIT} />
        <p className={`mt-1 text-right text-xs ${text.length > X_LIMIT - 20 ? "text-amber-600" : "muted"}`}>{text.length}/{X_LIMIT}</p>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <a className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800" href={`/api/videos/${videoId}/stream?download=1`} download>1. Download video</a>
        <Button variant="secondary" onClick={open} disabled={!text.trim()}>2. Open X compose window</Button>
      </div>
    </Card>
  );
}
