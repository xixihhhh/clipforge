import { describe, it, expect } from "vitest";
import {
  buildOverlayFiltergraph,
  ECOMMERCE_OVERLAY_TYPES,
  escapeXml,
  getPlatformSafeZone,
  measureEcommerceOverlay,
  renderEcommerceOverlaySvg,
  type EcommerceOverlaySpec,
} from "@/lib/ecommerce-overlays";
import { buildOverlayFiltergraph as renderModuleBuildOverlayFiltergraph } from "@/lib/video-composer/ecommerce-overlay-render";

describe("renderEcommerceOverlaySvg", () => {
  it("renders all 10 deterministic overlay card types as valid XML SVGs", () => {
    const specs: EcommerceOverlaySpec[] = [
      {
        type: "price-drop",
        originalPrice: 99.9,
        promoPrice: 49.9,
        currency: "$",
      },
      {
        type: "spec-bullets",
        title: "Why Creators Love It",
        bullets: ["4K 60fps HDR", "12h Battery Life", "Pocket-Sized 140g", "4th bullet clipped"],
      },
      {
        type: "before-after",
        beforeLabel: "BEFORE",
        afterLabel: "AFTER 7 DAYS",
      },
      {
        type: "countdown-bar",
        label: "FLASH DEAL",
        timerText: "00:09:59",
        progress: 0.65,
      },
      {
        type: "cta-pill",
        text: "Tap TikTok Shop",
        platform: "tiktok",
        subtext: "Free Shipping Today",
      },
      {
        type: "price-drop-slam",
        originalPrice: 999,
        promoPrice: 99,
        currency: "¥",
        slamTag: "直降90%",
        subtitle: "工厂直发限时价",
      },
      {
        type: "live-comment-box",
        author: "@skincare_mia",
        replyLabel: "Reply to @skincare_mia",
        comment: "Does this actually stay matte after 8 hours in humidity?",
        platform: "tiktok",
      },
      {
        type: "ticking-checklist",
        title: "3 REASONS IT SELLS OUT",
        items: ["Zero white cast", "SPF 50+ PA++++", "Pocket airless pump", "4th item ignored"],
        checkedCount: 3,
      },
      {
        type: "tactile-receipt",
        header: "CREATOR VALUE RECEIPT",
        items: [
          { label: "Flagship Retail", value: "¥599" },
          { label: "Travel Refill", value: "¥129" },
          { label: "Live Drop Discount", value: "-¥529" },
        ],
        totalLabel: "TODAY TOTAL",
        totalValue: "¥199",
        footer: "TRANSPARENT COST · ZERO MARKUP",
      },
      {
        type: "before-after-wipe",
        beforeLabel: "RAW FOOTAGE",
        afterLabel: "GRADED + CLEAN",
        splitPct: 0.55,
        metricBadge: "1-TAP RESTORE",
      },
    ];

    expect(ECOMMERCE_OVERLAY_TYPES).toHaveLength(10);
    expect(specs.map((s) => s.type)).toEqual([...ECOMMERCE_OVERLAY_TYPES]);

    for (const spec of specs) {
      const svgA = renderEcommerceOverlaySvg(spec);
      const svgB = renderEcommerceOverlaySvg(spec);
      expect(svgA).toBe(svgB);
      expect(svgA.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
      expect(svgA.endsWith("</svg>")).toBe(true);
      const { width, height } = measureEcommerceOverlay(spec);
      expect(svgA).toContain(`viewBox="0 0 ${width} ${height}"`);
    }

    const priceSvg = renderEcommerceOverlaySvg(specs[0]);
    expect(priceSvg).toContain("-50%");
    expect(priceSvg).toContain("$49.9");
    expect(priceSvg).toContain("$99.9");
    expect(priceSvg).toContain('text-decoration="line-through"');

    const bulletsSvg = renderEcommerceOverlaySvg(specs[1]);
    expect(bulletsSvg).toContain("4K 60fps HDR");
    expect(bulletsSvg).toContain("Pocket-Sized 140g");
    expect(bulletsSvg).not.toContain("4th bullet clipped");

    const beforeAfterSvg = renderEcommerceOverlaySvg(specs[2]);
    expect(beforeAfterSvg).toContain("BEFORE");
    expect(beforeAfterSvg).toContain("AFTER 7 DAYS");

    const countdownSvg = renderEcommerceOverlaySvg(specs[3]);
    expect(countdownSvg).toContain("FLASH DEAL");
    expect(countdownSvg).toContain("00:09:59");

    const shopifyCta = renderEcommerceOverlaySvg({
      type: "cta-pill",
      text: "Order on Shopify",
      platform: "shopify",
    });
    expect(shopifyCta).toContain("#008060");

    // Verify all 5 new kinetic e-commerce presets
    const slamSvg = renderEcommerceOverlaySvg(specs[5]);
    expect(slamSvg).toContain("¥999");
    expect(slamSvg).toContain("¥99");
    expect(slamSvg).toContain("直降90%");

    const commentSvg = renderEcommerceOverlaySvg(specs[6]);
    expect(commentSvg).toContain("@skincare_mia");
    expect(commentSvg).toContain("Reply to @skincare_mia");
    expect(commentSvg).toContain("Does this actually stay matte");

    const checklistSvg = renderEcommerceOverlaySvg(specs[7]);
    expect(checklistSvg).toContain("3/3 CHECKED");
    expect(checklistSvg).toContain("Zero white cast");
    expect(checklistSvg).not.toContain("4th item ignored");

    const receiptSvg = renderEcommerceOverlaySvg(specs[8]);
    expect(receiptSvg).toContain("CREATOR VALUE RECEIPT");
    expect(receiptSvg).toContain("¥199");
    expect(receiptSvg).toContain("Flagship Retail");

    const wipeSvg = renderEcommerceOverlaySvg(specs[9]);
    expect(wipeSvg).toContain("RAW FOOTAGE");
    expect(wipeSvg).toContain("GRADED + CLEAN");
    expect(wipeSvg).toContain("1-TAP RESTORE");
  });

  it("escapes XML/XSS payloads and sanitizes untrusted color/font attributes across presets", () => {
    const xssPayload = `</text><script>alert("xss")</script>&'<>`;
    const svg = renderEcommerceOverlaySvg(
      {
        type: "cta-pill",
        text: xssPayload,
        subtext: `Click "here" & <win>`,
        accentColor: `red" onload="alert(1)`,
      },
      { fontFamily: `Arial";><script>evil()</script>` },
    );

    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain('onload="alert(1)"');
    expect(svg).toContain("&lt;/text&gt;&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;&amp;&#39;&lt;&gt;");
    expect(svg).toContain("#FE2C55");
    expect(escapeXml("A & B < C > \"D\" 'E'\u0000")).toBe("A &amp; B &lt; C &gt; &quot;D&quot; &#39;E&#39;");

    const commentXss = renderEcommerceOverlaySvg({
      type: "live-comment-box",
      author: `@<evil>`,
      comment: `"><img src=x onerror=alert(1)>`,
      accentColor: `javascript:alert(1)`,
    });
    expect(commentXss).not.toContain("<img");
    expect(commentXss).toContain("&lt;evil&gt;");
  });
});

describe("buildOverlayFiltergraph", () => {
  it("clamps coordinates into TikTok / Douyin / Reels safe zones avoiding bottom captions & right buttons", () => {
    const douyinSafe = getPlatformSafeZone("douyin", 1080, 1920);
    expect(douyinSafe.right).toBeGreaterThanOrEqual(150);
    expect(douyinSafe.bottom).toBeGreaterThanOrEqual(450);

    const priceSpec: EcommerceOverlaySpec = {
      type: "price-drop",
      originalPrice: 199,
      promoPrice: 99,
      currency: "¥",
    };
    const ctaSpec: EcommerceOverlaySpec = {
      type: "cta-pill",
      text: "点击下方小黄车",
      platform: "douyin",
    };

    const result = buildOverlayFiltergraph(
      [
        {
          id: "price",
          spec: priceSpec,
          startSec: 1.5,
          endSec: 5.0,
          // Deliberately try to place inside the right action bar & bottom caption zone
          x: 900,
          y: 1850,
        },
        {
          id: "cta",
          spec: ctaSpec,
          startSec: 8.0,
          endSec: 12.0,
          anchor: "bottom-center",
        },
      ],
      { width: 1080, height: 1920, platform: "douyin" },
    );

    expect(result.placements).toHaveLength(2);
    const [pricePlacement, ctaPlacement] = result.placements;

    expect(pricePlacement.clamped).toBe(true);
    expect(pricePlacement.x).toBeGreaterThanOrEqual(douyinSafe.left);
    expect(pricePlacement.x + pricePlacement.width).toBeLessThanOrEqual(1080 - douyinSafe.right);
    expect(pricePlacement.y).toBeGreaterThanOrEqual(douyinSafe.top);
    expect(pricePlacement.y + pricePlacement.height).toBeLessThanOrEqual(1920 - douyinSafe.bottom);

    expect(ctaPlacement.x + ctaPlacement.width).toBeLessThanOrEqual(1080 - douyinSafe.right);
    expect(ctaPlacement.y + ctaPlacement.height).toBeLessThanOrEqual(1920 - douyinSafe.bottom);

    expect(result.outputLabel).toBe("[vout]");
    expect(result.filters).toHaveLength(2);
    expect(result.filterComplex).toBe(
      `[0:v][1:v]overlay=x=${pricePlacement.x}:y=${pricePlacement.y}:enable='between(t,1.500,5.000)'[ov0];` +
        `[ov0][2:v]overlay=x=${ctaPlacement.x}:y=${ctaPlacement.y}:enable='between(t,8.000,12.000)'[vout]`,
    );
  });

  it("supports kinetic entrance animations (slide-up, pop-in, fade) with alpha fade & time expressions", () => {
    expect(renderModuleBuildOverlayFiltergraph).toBe(buildOverlayFiltergraph);

    const res = buildOverlayFiltergraph(
      [
        {
          id: "slam",
          spec: { type: "price-drop-slam", originalPrice: 999, promoPrice: 99, currency: "¥" },
          startSec: 1.0,
          endSec: 4.5,
          animation: "slide-up",
          animationDurationSec: 0.4,
        },
        {
          id: "comment",
          spec: { type: "live-comment-box", author: "@mia", comment: "Worth it?" },
          startSec: 0.2,
          endSec: 3.0,
          animation: "pop-in",
          animationDurationSec: 0.35,
        },
        {
          id: "receipt",
          spec: { type: "tactile-receipt", items: [{ label: "Bundle", value: "$29" }], totalValue: "$29" },
          startSec: 4.5,
          endSec: 8.0,
          animation: "fade",
          animationDurationSec: 0.3,
        },
      ],
      { width: 1080, height: 1920, platform: "tiktok" },
    );

    expect(res.placements.map((p) => p.animation)).toEqual(["slide-up", "pop-in", "fade"]);
    expect(res.filterComplex).toContain("format=rgba,fade=t=in:st=1.000:");
    expect(res.filterComplex).toContain(":alpha=1[ov_anim_0]");
    expect(res.filterComplex).toContain("pow(1-(t-1.000)/0.400,2)");
    expect(res.filterComplex).toContain("sin(PI*(t-0.200)/0.350)");
    expect(res.filterComplex).toContain("fade=t=in:st=4.500:d=0.300:alpha=1[ov_anim_2]");
    expect(res.outputLabel).toBe("[vout]");
  });

  it("builds 3-layer foreground depth matte filtergraphs (background -> behind-subject card -> matted subject -> front CTA)", () => {
    const rgbaGraph = buildOverlayFiltergraph(
      [
        {
          id: "behind-price",
          spec: { type: "price-drop-slam", originalPrice: 999, promoPrice: 99, currency: "¥" },
          startSec: 0.5,
          endSec: 4.0,
          animation: "slide-up",
          layer: "behind-subject",
        },
        {
          id: "front-cta",
          spec: { type: "cta-pill", text: "Tap Cart", platform: "douyin" },
          startSec: 2.0,
          endSec: 5.0,
          animation: "fade",
          layer: "front",
        },
      ],
      {
        width: 1080,
        height: 1920,
        platform: "douyin",
        foregroundMattePath: "/tmp/presenter-matte.png",
      },
    );

    expect(rgbaGraph.hasForegroundMatte).toBe(true);
    expect(rgbaGraph.foregroundMatteLabel).toBe("[3:v]");
    expect(rgbaGraph.foregroundMattePath).toBe("/tmp/presenter-matte.png");
    expect(rgbaGraph.filterComplex).toContain("[ov_behind_0]");
    expect(rgbaGraph.filterComplex).toContain("[3:v]scale=1080:1920:flags=lanczos,format=rgba[fg_matte]");
    expect(rgbaGraph.filterComplex).toContain("[ov_behind_0][fg_matte]overlay=x=0:y=0:shortest=1[ov_fg_merged]");
    expect(rgbaGraph.filterComplex).toContain("[ov_fg_merged][ov_anim_1]overlay=");
    expect(rgbaGraph.filterComplex.endsWith("[vout]")).toBe(true);

    // Also verify luma-mask alphamerge mode
    const lumaGraph = buildOverlayFiltergraph(
      [
        {
          id: "behind-price",
          spec: { type: "price-drop-slam", originalPrice: 999, promoPrice: 99, currency: "¥" },
          startSec: 0.5,
          endSec: 4.0,
        },
      ],
      {
        width: 1080,
        height: 1920,
        foregroundMattePath: "/tmp/mask-luma.mp4",
        foregroundMatteMode: "luma-mask",
      },
    );

    expect(lumaGraph.hasForegroundMatte).toBe(true);
    expect(lumaGraph.filterComplex).toContain("[0:v]split=2[bg_depth_base][fg_depth_src]");
    expect(lumaGraph.filterComplex).toContain("alphamerge[fg_matte]");
    expect(lumaGraph.filterComplex).toContain("[ov_behind_0][fg_matte]overlay=x=0:y=0:shortest=1[vout]");
  });

  it("uses platform default dimensions when width/height are omitted and handles empty overlays", () => {
    const empty = buildOverlayFiltergraph([], { platform: "xiaohongshu" });
    expect(empty.filterComplex).toBe("");
    expect(empty.outputLabel).toBe("[0:v]");
    expect(empty.hasForegroundMatte).toBe(false);
    expect(empty.safeZone.left + empty.safeZone.width + empty.safeZone.right).toBe(1080);
    expect(empty.safeZone.top + empty.safeZone.height + empty.safeZone.bottom).toBe(1440);
  });
});
