"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useApi } from "@/components/hooks";
import { AiPanel } from "@/components/ai-panel";
import { EmptyState, PageHeader, Skeleton, cx, Button } from "@/components/ui";
import { VideoThumb } from "@/components/video-thumb";
import * as I from "@/components/icons";

export function AiView() {
  const params = useSearchParams();
  const router = useRouter();
  const selected = params.get("video");
  const { data } = useApi<{ items: any[] }>("/api/videos?status=READY&limit=60");
  const detail = useApi<{ video: any }>(selected ? `/api/videos/${selected}` : null);

  return (
    <div className="animate-fade-in">
      <PageHeader title="AI title generator" description="Pick a video. The AI looks at the footage and writes 5 titles, 3 captions, hashtags, a description and platform-specific versions. You choose and edit; nothing is published automatically." />
      {data && data.items.length === 0 ? (
        <div className="card"><EmptyState icon={<I.ISparkles />} title="No processed videos yet" description="Upload a video first." action={<Link href="/upload"><Button size="sm">Upload</Button></Link>} /></div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
          <ul className="flex gap-3 overflow-x-auto pb-2 lg:max-h-[75vh] lg:flex-col lg:overflow-y-auto lg:pb-0">
            {!data && Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20 w-48 shrink-0 lg:w-full" />)}
            {data?.items.map((v) => (
              <li key={v.id} className="shrink-0">
                <button onClick={() => router.replace(`/ai?video=${v.id}`)} className={cx("card flex w-56 items-center gap-3 p-2 text-left lg:w-full", selected === v.id && "ring-2 ring-brand-500")}>
                  <VideoThumb video={v} className="aspect-video w-24 shrink-0" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{v.title}</p>
                    <p className="text-xs muted">{v.aiStatus === "DONE" ? "Has suggestions" : v.aiStatus === "RUNNING" || v.aiStatus === "QUEUED" ? "Analyzing…" : "Not analyzed"}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
          <div>
            {!selected ? (
              <div className="card"><EmptyState icon={<I.ISparkles />} title="Choose a video" description="Select a video on the left to generate or review suggestions." /></div>
            ) : !detail.data ? (
              <Skeleton className="h-96" />
            ) : (
              <>
                <AiPanel key={selected} video={detail.data.video} />
                <div className="mt-4 text-right"><Link href={`/library/${selected}`}><Button variant="secondary">Schedule this video →</Button></Link></div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
