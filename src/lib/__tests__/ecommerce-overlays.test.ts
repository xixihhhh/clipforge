import { describe, it, expect } from "vitest";
import {
  buildOverlayFiltergraph,
  escapeXml,
  getPlatformSafeZone,
  measureEcommerceOverlay,
  renderEcommerceOverlaySvg,
  type EcommerceOverlaySpec,
} from "@/lib/ecommerce-overlays";

describe("renderEcommerceOverlaySvg", () => {
  it("renders all 5 deterministic overlay card types as valid XML SVGs", () => {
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
    ];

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
  });

  it("escapes XML/XSS payloads and sanitizes untrusted color/font attributes", () => {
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

  it("uses platform default dimensions when width/height are omitted and handles empty overlays", () => {
    const empty = buildOverlayFiltergraph([], { platform: "xiaohongshu" });
    expect(empty.filterComplex).toBe("");
    expect(empty.outputLabel).toBe("[0:v]");
    expect(empty.safeZone.left + empty.safeZone.width + empty.safeZone.right).toBe(1080);
    expect(empty.safeZone.top + empty.safeZone.height + empty.safeZone.bottom).toBe(1440);
  });
});
