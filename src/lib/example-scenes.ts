/**
 * Original motion artwork shared by the local editor, the offline pack builder
 * and replacement stills. The only embedded image is an already decoded JPEG.
 */
export type GraphicPack = "saas" | "podcast";
const xml = (value: string) => value.replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
const repeat = (count: number, fn: (i: number) => string) => Array.from({ length: count }, (_, i) => fn(i)).join("");
const text = (x: number, y: number, content: string, size: number, color: string, weight = 500, font = "Arial, sans-serif") =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" font-family="${font}" fill="${color}">${xml(content)}</text>`;
const round = (x: number, y: number, width: number, height: number, radius: number, color: string) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${color}"/>`;
const dot = (x: number, y: number, radius: number, color: string) =>
  `<circle cx="${x}" cy="${y}" r="${radius}" fill="${color}"/>`;
const ease = (v: number) => 1 - (1 - Math.max(0, Math.min(1, v))) ** 3;
const titleWidth = (name: string) => Math.max(1, Array.from(name).reduce((n, c) =>
  n + (/[\u0020-\u007e]/.test(c) ? /[WM@%]/.test(c) ? 1 : .62 : 1), 0));

function dashboard(i: number, t: number, picture?: string) {
  const dark = "#101a36";
  const blue = "#315ae8";
  const fields = ["Design review", "Invite the team", "Publish release"];
  const header = ["Messages", "Team inbox", "This week", "Launch plan"][i];
  const open = ease(t * 3);
  const rows = repeat(3, r => {
    const y = 165 + r * 77;
    const ready = i === 3 && ease((t - r * 0.18) * 5);
    return `<g transform="translate(${(1 - ease(t * 5 - r * 0.4)) * 22} 0)">
      ${round(26, y, 544, 64, 14, r === 1 && i === 1 ? "#e3ecff" : "#f2f5fb")}
      ${round(43, y + 20, 24, 24, 7, ready ? "#119e80" : "#d1ddef")}
      ${ready ? `<path d="M49 ${y + 32}l5 5 8 -10" fill="none" stroke="white" stroke-width="3"/>` : ""}
      ${text(83, y + 40, fields[r], 20, dark, 600)}
      ${i < 2 ? round(440, y + 27, [90, 64, 84][r], 9, 5, "#c7d5ef")
        : dot(414, y + 32, 19, ["#eec9fd", "#b6ddff", "#ffcf9e"][r]) +
          text(407, y + 39, "AKM"[r], 18, dark, 700) + text(452, y + 39, ["Mon", "Wed", "Fri"][r], 18, "#506185", 600)}
    </g>`;
  });
  const image = picture ? `<clipPath id="screen"><rect x="22" y="64" width="552" height="323" rx="14"/></clipPath>
    <image x="22" y="64" width="552" height="323" preserveAspectRatio="xMidYMid meet" clip-path="url(#screen)" href="${picture}" xlink:href="${picture}"/>` : "";
  return `<g transform="translate(${602 + 30 * (1 - open)} ${118 + Math.sin(t * Math.PI * 2) * 5})">
    ${round(10, 19, 596, 414, 25, "#09143e")}
    ${round(0, 0, 596, 414, 25, "#ffffff")}
    ${repeat(3, n => dot(32 + n * 18, 28, 5, ["#ff9378", "#fac956", "#50c6a3"][n]))}
    ${round(152, 17, 292, 24, 8, "#f0f4fc")}
    ${text(250, 34, "Workspace", 14, "#6981af", 600)}
    ${picture ? image : text(29, 112, header, 32, dark, 700) + round(30, 135, 535, 6, 3, "#e4ebff") +
      round(30, 135, Math.max(6, 535 * (i + open) / 4), 6, 3, blue) + rows}
    <g transform="translate(${[415, 340, 430, 100][i] + 82 * (1 - open)} ${[205, 300, 242, 290][i] + 60 * (1 - open)})">
      <path d="M0 0L11 53L23 36L45 33Z" fill="${blue}" stroke="white" stroke-width="3" stroke-linejoin="round"/>
    </g>
  </g>`;
}

function launch(i: number, t: number, title: string, picture?: string) {
  const headings = [["Lost in", "the chat?"], ["One shared", "inbox."], ["Tasks with", "an owner."], ["Ready", "to ship."]][i];
  const accent = "#c2fd7a";
  return `<defs>
    <radialGradient id="sky" cx=".8" cy=".35" r=".82"><stop stop-color="#4071ff"/><stop offset=".6" stop-color="#1c329e"/><stop offset="1" stop-color="#0a1145"/></radialGradient>
    <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#92baff" stroke-opacity=".16"/></pattern>
  </defs>
  ${round(0, 0, 1280, 720, 0, "url(#sky)")}${round(0, 0, 1280, 720, 0, "url(#grid)")}
  <g opacity=".3" fill="none" stroke="#adcbff">${repeat(8, n =>
    `<ellipse cx="980" cy="350" rx="${420 + n * 16 + t * 10}" ry="${270 + n * 12}" transform="rotate(-26 980 350)"/>`)}</g>
  <g transform="translate(73 66) rotate(-22 22 22)">${repeat(3, n => round(2 + n * 14, [15, 2, 9][n], 10, [28, 41, 34][n], 4, accent))}</g>
  ${text(130, 101, title, Math.min(35, 405 / titleWidth(title)), "#fff", 700)}
  ${text(78, 224, "RELEASE  /  0" + (i + 1), 19, accent, 700)}
  <g transform="translate(0 ${18 * (1 - ease(t * 5))})">
    ${text(72, 333, headings[0], 82, "white", 700)}
    ${text(72, 425, headings[1], 82, "#aac8ff", 700)}
  </g>
  ${repeat(4, n => round(80 + n * 62, 495, 51, 6, 3, n <= i ? accent : "#42569e"))}
  ${dashboard(i, t, picture)}`;
}

function podcast(i: number, t: number, title: string, picture?: string) {
  const cream = "#f8efd9", black = "#132932", red = "#f3603e";
  const tint = [red, "#71cabe", "#f6b947"][i];
  const progress = (i + t) / 3;
  const wave = repeat(62, n => {
    const value = 7 + (12 + 44 * Math.abs(Math.sin(n * .37))) * (.5 + .5 * Math.sin(1.7 * n + 11 * t));
    return round(66 + n * 9.5, 900 - value / 2, 5, value, 2.5, n / 62 <= progress ? cream : "#477078");
  });
  return `<defs>
    <radialGradient id="record" cx=".3" cy=".1" r=".95"><stop stop-color="#42626a"/><stop offset=".58" stop-color="#172e39"/><stop offset="1" stop-color="#071d26"/></radialGradient>
    <clipPath id="sleeve"><rect x="64" y="354" width="403" height="403" rx="10"/></clipPath>
  </defs>
  ${round(0, 0, 720, 1280, 0, black)}
  ${round(0, 0, 720, 263, 0, cream)}
  ${dot(78, 69, 10, red)}
  ${text(105, 76, "PODCAST   /   017", 22, black, 700)}
  ${text(549, 76, "0" + (i + 1) + "   /   03", 22, black, 600)}
  ${text(58, 192, title, Math.min(92, 598 / titleWidth(title)), black, 700, "Georgia, serif")}
  <g transform="translate(${395 + ease(t * 4) * 56} 556) rotate(${t * 70 + 70 * i})">
    ${dot(0, 0, 203, "url(#record)")}
    ${repeat(28, n => `<circle r="${82 + n * 4.25}" stroke="#88a3a9" stroke-opacity=".33" fill="none"/>`)}
    ${dot(0, 0, 73, tint)}${dot(0, 0, 10, black)}${round(-30, -46, 60, 6, 3, black)}
  </g>
  ${round(64, 365, 403, 404, 11, "#071b23")}
  <g clip-path="url(#sleeve)">
    ${round(64, 354, 403, 403, 0, tint)}
    ${picture ? `<image x="64" y="354" width="403" height="403" preserveAspectRatio="xMidYMid slice" href="${picture}" xlink:href="${picture}"/>`
      : `${dot(364, 465, 144, cream)}
        ${repeat(16, n => `<path d="M32 ${553 + n * 14}Q185 ${370 + n * 14 + 10 * Math.sin(t * 6)} 305 ${540 + n * 14}T555 ${498 + n * 14}" stroke="${black}" stroke-width="6" fill="none"/>`)}
        ${text(91, 514, "“", 190, black, 700, "Georgia, serif")}`}
  </g>
  ${text(66, 849, ["THE QUESTION", "THE PAUSE", "THE HABIT"][i], 22, cream, 700)}
  ${text(576, 849, "00:" + String(Math.floor(progress * 12)).padStart(2, "0"), 22, cream, 500)}
  ${wave}${round(66, 951, 586, 3, 1, "#39606a")}${round(66, 951, 586 * progress, 3, 1, tint)}
  ${dot(66 + 586 * progress, 952, 7, tint)}`;
}

export function exampleScene(pack: GraphicPack, index: number, progress: number, name: string, jpeg?: string) {
  const landscape = pack === "saas";
  const width = landscape ? 1280 : 720, height = landscape ? 720 : 1280;
  const art = landscape ? launch : podcast;
  const title = Array.from(name).slice(0, 22).join("");
  const picture = jpeg && /^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(jpeg) ? jpeg : undefined;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${art(index, progress, title, picture)}</svg>`;
}
