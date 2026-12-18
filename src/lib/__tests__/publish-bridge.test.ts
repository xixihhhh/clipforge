import { describe, expect, it, vi } from "vitest";
import {
  buildBridgePublishRequest,
  fetchBridgeAnalytics,
  mapBridgeAnalyticsToMetricInput,
  PublishComplianceError,
  publishViaBridge,
  type FetchLike,
} from "@/lib/publish-bridge";
import {
  aggregateByHook,
  aggregateByStyle,
  buildPerformanceHint,
  topConvertingHook,
  topConvertingStyle,
} from "@/lib/performance-insights";

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("publish-bridge safety & request builders", () => {
  it("defaults strictly to draft: true for Postiz (TikTok/Shorts/Reels) and redacts API keys", () => {
    const req = buildBridgePublishRequest(
      {
        provider: "postiz",
        baseUrl: "https://api.postiz.com/",
        apiKey: "pk_live_super_secret_123",
        integrationId: "int-tiktok-01",
      },
      {
        projectId: "proj-pub-1",
        compositionId: "comp-1",
        platform: "tiktok",
        videoUrl: "https://cdn.example.com/final.mp4",
        title: "Matcha Whisk 15s Launch",
        tags: ["#matcha", "tiktokshop"],
      },
    );

    expect(req.draft).toBe(true);
    expect(req.url).toBe("https://api.postiz.com/public/v1/posts");
    expect(req.body.type).toBe("draft");
    expect(req.redactedHeaders.Authorization).toBe("[REDACTED]");
    expect(JSON.stringify(req.redactedHeaders)).not.toContain("pk_live_super_secret_123");

    const posts = req.body.posts as Array<Record<string, unknown>>;
    const settings = posts[0].settings as Record<string, unknown>;
    expect(settings.__type).toBe("tiktok");
    expect(settings.privacy_level).toBe("SELF_ONLY");
    expect(settings.is_aigc).toBe(true);
  });

  it("blocks live publishing (draft: false) unless complianceConfirmed: true for GB 45438 / ad-law safety", () => {
    expect(() =>
      buildBridgePublishRequest(
        {
          provider: "social-auto-upload",
          webhookUrl: "http://127.0.0.1:5409/upload",
        },
        {
          projectId: "proj-pub-2",
          platform: "douyin",
          videoUrl: "/data/output/proj-pub-2/final.mp4",
          title: "Sunscreen Mist Demo",
          draft: false, // missing complianceConfirmed!
        },
      ),
    ).toThrow(PublishComplianceError);

    const confirmed = buildBridgePublishRequest(
      {
        provider: "social-auto-upload",
        webhookUrl: "http://127.0.0.1:5409/upload",
        authToken: "wh_secret_abc",
        accountId: "douyin-store-01",
      },
      {
        projectId: "proj-pub-2",
        platform: "shipinhao",
        videoUrl: "/data/output/proj-pub-2/final.mp4",
        title: "Sunscreen Mist Demo",
        draft: false,
        complianceConfirmed: true,
        aigcDisclosed: true,
      },
    );

    expect(confirmed.draft).toBe(false);
    expect(confirmed.body.platform).toBe("tencent_channels");
    expect(confirmed.body.publishMode).toBe("live");
    expect(confirmed.body.compliance).toEqual({
      gb45438AigcDisclosed: true,
      adLawConfirmed: true,
    });
    expect(confirmed.redactedHeaders.Authorization).toBe("[REDACTED]");
  });

  it("rejects non-HTTP(S) bridge URLs", () => {
    expect(() =>
      buildBridgePublishRequest(
        { provider: "webhook", webhookUrl: "file:///etc/passwd" },
        {
          projectId: "proj-bad",
          platform: "xiaohongshu",
          videoUrl: "/tmp/a.mp4",
          title: "Test",
        },
      ),
    ).toThrow(PublishComplianceError);
  });
});

describe("publishViaBridge & fetchBridgeAnalytics (mocked HTTP)", () => {
  it("supports dryRun without invoking fetch, and posts drafts cleanly to Postiz and social-auto-upload", async () => {
    const fetchMock = vi.fn<FetchLike>(async (url) => {
      if (String(url).includes("postiz.com")) {
        return makeJsonResponse([{ postId: "pst_9001", releaseURL: "https://postiz.com/p/pst_9001" }], 201);
      }
      return makeJsonResponse({ taskId: "sau_42", status: "draft_saved" }, 200);
    });

    // 1) Dry run never touches network
    const dryRes = await publishViaBridge(
      {
        provider: "postiz",
        baseUrl: "https://api.postiz.com",
        apiKey: "key-1",
        integrationId: "int-reels-1",
      },
      {
        projectId: "p1",
        platform: "reels",
        videoUrl: "https://cdn.example.com/v.mp4",
        title: "Reels Draft",
        dryRun: true,
      },
      fetchMock,
    );
    expect(dryRes.ok).toBe(true);
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.draft).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    // 2) Postiz draft publish
    const postizRes = await publishViaBridge(
      {
        provider: "postiz",
        baseUrl: "https://api.postiz.com",
        apiKey: "key-1",
        integrationId: "int-shorts-1",
      },
      {
        projectId: "p1",
        platform: "shorts",
        videoUrl: "https://cdn.example.com/v.mp4",
        title: "Shorts Draft",
      },
      fetchMock,
    );
    expect(postizRes.ok).toBe(true);
    expect(postizRes.draft).toBe(true);
    expect(postizRes.status).toBe("draft_queued");
    expect(postizRes.remotePostId).toBe("pst_9001");

    // 3) social-auto-upload Douyin draft publish
    const douyinRes = await publishViaBridge(
      {
        provider: "social-auto-upload",
        webhookUrl: "http://127.0.0.1:5409/upload",
      },
      {
        projectId: "p2",
        platform: "douyin",
        videoUrl: "/tmp/out.mp4",
        title: "Douyin Draft",
      },
      fetchMock,
    );
    expect(douyinRes.ok).toBe(true);
    expect(douyinRes.draft).toBe(true);
    expect(douyinRes.remotePostId).toBe("sau_42");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("maps Postiz series and Douyin/XHS webhook analytics directly into performance-insights.ts MetricInput", async () => {
    const fetchMock = vi.fn<FetchLike>(async (url) => {
      if (String(url).includes("postiz.com")) {
        return makeJsonResponse([
          { label: "Views", data: [{ total: "12000" }, { total: "3000" }] },
          { label: "Likes", data: [{ total: "950" }] },
          { label: "Comments", data: [{ total: "120" }] },
          { label: "Shares", data: [{ total: "80" }] },
          { label: "Orders", data: [{ total: "150" }] },
        ]);
      }
      return makeJsonResponse({
        data: {
          play_count: 10000,
          digg_count: 820,
          comment_count: 64,
          share_count: 95,
          order_count: 130,
        },
      });
    });

    const postizStats = await fetchBridgeAnalytics(
      {
        provider: "postiz",
        baseUrl: "https://api.postiz.com",
        apiKey: "key-1",
        integrationId: "int-tiktok-1",
      },
      { postId: "pst_9001", style: "pain_point", hookId: "visual_shock" },
      fetchMock,
    );
    expect(postizStats.ok).toBe(true);
    expect(postizStats.metric).toEqual({
      style: "pain_point",
      hookId: "visual_shock",
      views: 15000,
      likes: 950,
      comments: 120,
      shares: 80,
      orders: 150,
    });

    const douyinStats = await fetchBridgeAnalytics(
      {
        provider: "social-auto-upload",
        webhookUrl: "http://127.0.0.1:5409/upload",
        analyticsUrl: "http://127.0.0.1:5409/analytics",
      },
      { postId: "dy_88", platform: "douyin", style: "pain_point", hookId: "visual_shock" },
      fetchMock,
    );
    expect(douyinStats.ok).toBe(true);
    expect(douyinStats.metric).toEqual({
      style: "pain_point",
      hookId: "visual_shock",
      views: 10000,
      likes: 820,
      comments: 64,
      shares: 95,
      orders: 130,
    });

    // Feed mapped metrics directly into ClipForge performance-insights.ts flywheel!
    const xhsMetric = mapBridgeAnalyticsToMetricInput(
      { stats: { read_count: 8000, like_count: 300, comment_count: 20, forward_count: 15, conversions: 24 } },
      { style: "story", hookId: "suspense_question" },
    );
    const records = [postizStats.metric, douyinStats.metric, xhsMetric];
    expect(aggregateByStyle(records)[0].style).toBe("pain_point");
    expect(aggregateByHook(records)[0].hookId).toBe("visual_shock");

    const topStyle = topConvertingStyle(records, 2);
    const topHook = topConvertingHook(records, 2);
    expect(topStyle?.style).toBe("pain_point");
    expect(topHook?.hookId).toBe("visual_shock");
    const hint = buildPerformanceHint(topStyle, topHook);
    expect(hint).toContain("pain_point");
    expect(hint).toContain("visual_shock");
  });
});
