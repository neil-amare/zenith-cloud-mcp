import type { VaultSummary, ServiceId } from "../shared/vault.js";
import type { UserRecord } from "../shared/users.js";
import { formatPhTime, formatRelativeAge } from "../shared/timePh.js";

const BENCH = {
  briefWarmMs: "35 ms",
  briefColdMs: "125 ms",
  searchWarmMs: "38 ms",
  tokensPerBrief: "2,218",
  legacyTokens: "40,000+",
  legacySeconds: "90+ sec",
  checkoutPages: "282",
  checkoutOffers: "144",
  checkoutSplitTests: "3",
  cmsPages: "96",
  cmsActive: "4",
  klaviyoCampaigns: "226",
  klaviyoFlows: "20",
  klaviyoLists: "13",
  klaviyoSegments: "45",
  mondayItems: "729",
  wpPages: "103",
};

function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type IconId = ServiceId | "chatgpt" | "claude" | "terminal";

const ICON_GLYPHS: Partial<Record<IconId, { bg: string; viewBox?: string; scale?: number; svg: string }>> = {
  zenith_cms: {
    bg: "#14141B",
    viewBox: "0 0 32 32",
    scale: 0.86,
    svg: '<path d="M6.8 9.2h14.6v2.8l-9.6 10.8h9.8v2.8H6.8v-2.8l9.6-10.8H6.8z" fill="#FFFFFF"/><circle cx="24.6" cy="7.2" r="2.8" fill="#E8C34A"/>',
  },
  amare_work_web: {
    bg: "#FFFFFF",
    viewBox: "1 1 30 30",
    scale: 0.72,
    svg: '<path fill="#F24141" fill-rule="evenodd" d="M1 1H31V19.5L20.5 31H1ZM26.5 5Q22 10 18 12.5L1.5 31H20.5V13.5L27.5 5Z"/>',
  },
  monday: {
    bg: "#FFFFFF",
    viewBox: "0 0 32 32",
    scale: 0.78,
    svg: '<path d="M5.6 23.6a2.6 2.6 0 0 1-2.2-3.9l5.3-8.8a2.6 2.6 0 1 1 4.4 2.7l-5.3 8.8a2.6 2.6 0 0 1-2.2 1.2z" fill="#FF3D57"/><path d="M14.2 23.6a2.6 2.6 0 0 1-2.2-3.9l5.3-8.8a2.6 2.6 0 1 1 4.4 2.7l-5.3 8.8a2.6 2.6 0 0 1-2.2 1.2z" fill="#FFCB00"/><circle cx="24.4" cy="20.9" r="2.7" fill="#00CA72"/>',
  },
  pumble: {
    bg: "#673AB7",
    viewBox: "0 0 300 300",
    scale: 0.92,
    svg: '<path d="M63 227C63 220.925 67.9249 216 74 216H140C146.075 216 151 220.925 151 227C151 233.075 146.075 238 140 238H74C67.9249 238 63 233.075 63 227Z" fill="#FFFFFF"/><path fill-rule="evenodd" clip-rule="evenodd" d="M117.738 63C87.5068 63 63 87.4005 63 117.5V150.2C63 162.24 72.8028 172 84.8951 172H183.262C213.493 172 238 147.6 238 117.5C238 87.4005 213.493 63 183.262 63H117.738ZM117.657 84.7757C99.5181 84.7757 84.814 99.416 84.814 117.476V139.276C84.814 145.296 89.7154 150.176 95.7615 150.176H183.221C201.36 150.176 216.064 135.535 216.064 117.476C216.064 99.416 201.36 84.7757 183.221 84.7757H117.657Z" fill="#FFFFFF"/>',
  },
  google_workspace: {
    bg: "#FFFFFF",
    viewBox: "0 0 48 48",
    scale: 0.64,
    svg: '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>',
  },
  wordpress: {
    bg: "#FFFFFF",
    viewBox: "0 0 24 24",
    scale: 0.64,
    svg: '<path fill="#21759B" d="M21.469 6.825c.84 1.537 1.318 3.3 1.318 5.175 0 3.979-2.156 7.456-5.363 9.325l3.295-9.527c.615-1.54.82-2.771.82-3.864 0-.405-.026-.78-.07-1.11m-7.981.105c.647-.03 1.232-.105 1.232-.105.582-.075.514-.93-.067-.899 0 0-1.755.135-2.88.135-1.064 0-2.85-.15-2.85-.15-.585-.03-.661.855-.075.885 0 0 .54.061 1.125.09l1.68 4.605-2.37 7.08L5.354 6.9c.649-.03 1.234-.1 1.234-.1.585-.075.516-.93-.065-.896 0 0-1.746.138-2.874.138-.2 0-.438-.008-.69-.015C4.911 3.15 8.235 1.215 12 1.215c2.809 0 5.365 1.072 7.286 2.833-.046-.003-.091-.009-.141-.009-1.06 0-1.812.923-1.812 1.914 0 .89.513 1.643 1.06 2.531.411.72.89 1.643.89 2.977 0 .915-.354 1.994-.821 3.479l-1.075 3.585-3.9-11.61.001.014zM12 22.784c-1.059 0-2.081-.153-3.048-.437l3.237-9.406 3.315 9.087c.024.053.05.101.078.149-1.12.393-2.325.609-3.582.609M1.211 12c0-1.564.336-3.05.935-4.39L7.29 21.709C3.694 19.96 1.212 16.271 1.211 12M12 0C5.385 0 0 5.385 0 12s5.385 12 12 12 12-5.385 12-12S18.615 0 12 0"/>',
  },
  checkout: {
    bg: "#FEF2F2",
    viewBox: "1 1 30 30",
    scale: 0.72,
    svg: '<path fill="#F24141" fill-rule="evenodd" d="M1 1H31V19.5L20.5 31H1ZM26.5 5Q22 10 18 12.5L1.5 31H20.5V13.5L27.5 5Z"/>',
  },
  klaviyo_amare: {
    bg: "#232325",
    viewBox: "0 0 24 24",
    scale: 0.68,
    svg: '<path fill="#FFFFFF" d="M21 18.5H3V5.5h18l-3.85 6.5L21 18.5z"/>',
  },
  github_amare: {
    bg: "#181717",
    viewBox: "0 0 24 24",
    scale: 0.64,
    svg: '<path fill="#FFFFFF" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>',
  },
  chatgpt: {
    bg: "#111111",
    viewBox: "0 0 24 24",
    scale: 0.62,
    svg: '<path fill="#FFFFFF" d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"/>',
  },
  claude: {
    bg: "#FBF1EC",
    viewBox: "0 0 24 24",
    scale: 0.64,
    svg: '<path fill="#D97757" d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z"/>',
  },
  terminal: {
    bg: "#F4F4F5",
    svg: '<rect x="3.5" y="5" width="17" height="14" rx="2.5" fill="none" stroke="#18181B" stroke-width="1.6"/><path d="M7.5 10l2.5 2-2.5 2M12.5 14.5h4" fill="none" stroke="#18181B" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  },
};

function iconTile(id: IconId | null, size = 32, fallbackLabel = ""): string {
  const g = id ? ICON_GLYPHS[id] : undefined;
  if (!g) {
    const letter = (fallbackLabel || "?").trim().charAt(0).toUpperCase() || "?";
    return `<span class="tile" style="width:${size}px;height:${size}px;background:#F4F4F5" aria-hidden="true"><span class="tile-letter" style="font-size:${Math.round(size * 0.42)}px">${esc(letter)}</span></span>`;
  }
  const vb = g.viewBox || "0 0 24 24";
  const dim = Math.round(size * (g.scale ?? 0.66));
  return `<span class="tile" style="width:${size}px;height:${size}px;background:${g.bg}" aria-hidden="true"><svg viewBox="${vb}" width="${dim}" height="${dim}">${g.svg}</svg></span>`;
}

export const ZENITH_WORDMARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 182 50" fill="none"><path d="M0 49.4211V42.8258L15.0221 24.3323H0.356997V17.8701H24.5622V23.9755L9.1831 42.8258H24.8728V49.4211H0Z" fill="#14141b"/><path d="M34.2778 49.4211V17.8701H55.4959V24.3323H41.6335V30.2582H54.7396V36.3636H41.6335V42.9145H56.2987V49.4211H34.2778Z" fill="#14141b"/><path d="M87.0993 17.8701L87.2788 38.4585H87.1436L74.4854 17.8701H65.7924V49.4191H73.1925L73.013 28.7884H73.1481L83.7108 45.943L85.0521 48.1246L93.3275 41.6846L94.4994 42.4488V17.8701H87.0993Z" fill="#14141b"/><path d="M105.465 17.8701V37.5129L108.39 34.184L113.132 38.2549V17.8701H105.465Z" fill="#14141b"/><path d="M137.603 24.3767V49.4211H129.981V24.3767H121.066V17.8701H146.518V24.3767H137.603Z" fill="#14141b"/><path d="M174.378 49.4211V36.2305H162.075V49.4211H154.453V17.8701H162.075V29.8126H174.378V17.8701H182V49.4211H174.378Z" fill="#14141b"/><path d="M129.899 49.4187H126.139L113.132 38.2545L108.39 34.1836L105.465 37.5125L98.7107 45.2026L94.4994 42.4484L93.3275 41.6842L85.0521 48.1243L85.8508 49.4187H79.2413L83.7108 45.9426L93.3275 38.4581L94.4994 39.2223L98.7107 41.9786L105.465 34.2864L108.39 30.9575L113.132 35.0284L129.899 49.4187Z" fill="#e8c34a"/><path d="M126.139 49.4187H85.8508L85.0521 48.1243L93.3275 41.6842L94.4994 42.4484L98.7107 45.2026L105.465 37.5125L108.39 34.1836L113.132 38.2545L126.139 49.4187Z" fill="#C5930E"/><path d="M115.782 6.90329C115.782 10.4842 112.88 13.3857 109.298 13.3857C105.716 13.3857 102.813 10.4822 102.813 6.90329C102.813 3.32436 105.718 0.420898 109.298 0.420898C112.878 0.420898 115.782 3.32235 115.782 6.90329Z" fill="#C5930E"/></svg>`;

export const ZENITH_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><rect width="32" height="32" rx="8" fill="#14141B"/><path d="M7.8 10.6h13.8v2.8l-9.2 10.4h9.4v2.8H7.8v-2.8L17 13.4H7.8z" fill="#FFFFFF"/><circle cx="24.4" cy="7.6" r="2.6" fill="#E8C34A"/></svg>`;

function zenithWordmark(height = 22): string {
  const width = Math.round((height * 182) / 50);
  return ZENITH_WORDMARK_SVG.replace(
    'viewBox="0 0 182 50"',
    `class="zwordmark" width="${width}" height="${height}" viewBox="0 0 182 50" aria-hidden="true"`,
  );
}

function zenithMark(size = 28): string {
  return ZENITH_ICON_SVG.replace(
    'viewBox="0 0 32 32"',
    `class="zmark" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true"`,
  );
}

const ICONS = {
  copy: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="5" y="5" width="8.5" height="8.5" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 3.2A1.6 1.6 0 0 0 9 2.5H4.3a1.8 1.8 0 0 0-1.8 1.8V9c0 .7.4 1.2 1 1.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  check: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chevron: '<svg class="chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  arrow: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  grip: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><g fill="currentColor"><circle cx="5.5" cy="3.5" r="1.3"/><circle cx="10.5" cy="3.5" r="1.3"/><circle cx="5.5" cy="8" r="1.3"/><circle cx="10.5" cy="8" r="1.3"/><circle cx="5.5" cy="12.5" r="1.3"/><circle cx="10.5" cy="12.5" r="1.3"/></g></svg>',
  clock: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 4.8V8l2.2 1.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  key: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="8" cy="15" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 12l8-8M16 7l2.5 2.5M14 9l2 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  lock: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  shield: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 1.8l5 1.9v4c0 3.2-2.1 5.6-5 6.6-2.9-1-5-3.4-5-6.6v-4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.8 8l1.6 1.6 2.9-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  plug: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M6 1.8v3M10 1.8v3M4 4.8h8v2.5a4 4 0 0 1-8 0zM8 11.3v3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  grid: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="2" width="5" height="5" rx="1.2"/><rect x="9" y="2" width="5" height="5" rx="1.2"/><rect x="2" y="9" width="5" height="5" rx="1.2"/><rect x="9" y="9" width="5" height="5" rx="1.2"/></g></svg>',
  users: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="6" cy="5.5" r="2.5"/><path d="M1.8 13.5c.5-2.3 2.2-3.5 4.2-3.5s3.7 1.2 4.2 3.5"/><path d="M10.5 3.2a2.4 2.4 0 0 1 0 4.6M12 10.3c1.2.5 2 1.6 2.3 3.2"/></g></svg>',
  clockLg: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  mail: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="2" y="3.5" width="12" height="9" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.6 4.5L8 8.6l5.4-4.1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  eye: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  pen: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M10.5 2.5l3 3L6 13H3v-3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
};

function initials(nameOrEmail: string): string {
  const base = String(nameOrEmail || "").split("@")[0].replace(/[._-]+/g, " ").trim();
  const parts = base.split(/\s+/).filter(Boolean);
  const out = parts.length >= 2 ? parts[0][0] + parts[1][0] : base.slice(0, 2);
  return (out || "?").toUpperCase();
}

function copyField(id: string, value: string, label: string, opts: { primary?: boolean; ariaLabel?: string } = {}): string {
  return `<div class="copy-field">
    <input id="${esc(id)}" type="text" readonly value="${esc(value)}" aria-label="${esc(opts.ariaLabel || label)}">
    <button class="btn ${opts.primary ? "btn-primary" : "btn-secondary"} btn-sm" type="button" data-copy-target="${esc(id)}">${ICONS.copy}<span>${esc(label)}</span></button>
  </div>`;
}

function pageShell(title: string, body: string, variant: "app" | "auth" = "app"): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${esc(title)}</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Geist:wght@400..700&family=Geist+Mono:wght@400..600&display=swap" rel="stylesheet" referrerpolicy="no-referrer">
  <style>
    :root {
      --bg: #FAFAFA;
      --card: #FFFFFF;
      --subtle: #F4F4F5;
      --subtle-2: #FAFAFA;
      --ink: #0A0A0A;
      --fg: #18181B;
      --muted: #52525B;
      --dim: #71717A;
      --line: #E5E7EB;
      --line-soft: #F0F0F2;
      --line-strong: #D4D4D8;
      --primary: #111111;
      --primary-hover: #27272A;
      --gold: #F5C518;
      --gold-deep: #EAB308;
      --gold-tint: #FEF9C3;
      --gold-tint-2: #FEFCE8;
      --gold-ink: #854D0E;
      --gold-line: #FDE68A;
      --ok: #10B981;
      --ok-tint: #ECFDF5;
      --ok-ink: #047857;
      --ok-line: #A7F3D0;
      --err: #EF4444;
      --err-tint: #FEF2F2;
      --err-ink: #B91C1C;
      --err-line: #FECACA;
      --r-ctrl: 8px;
      --r-card: 12px;
      --shadow-xs: 0 1px 2px rgba(0, 0, 0, 0.04);
      --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.04), 0 1px 3px rgba(0, 0, 0, 0.03);
      --shadow-md: 0 8px 24px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.04);
      --ring: 0 0 0 3px rgba(245, 197, 24, 0.35);
      --sans: 'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      --mono: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    html { background: var(--bg); color: var(--fg); -webkit-font-smoothing: antialiased; }
    body { margin: 0; font-family: var(--sans); font-size: 15px; line-height: 1.5; color: var(--fg); background: var(--bg); }
    a { color: var(--ink); text-decoration: none; }
    a.link { color: var(--ink); font-weight: 500; text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--line-strong); }
    a.link:hover { text-decoration-color: var(--ink); }
    :focus-visible { outline: 2px solid var(--gold-deep); outline-offset: 2px; }
    strong { color: var(--ink); font-weight: 600; }
    svg { flex-shrink: 0; }

    .skip { position: absolute; left: -9999px; top: 8px; background: var(--primary); color: #fff; padding: 8px 12px; border-radius: var(--r-ctrl); font-size: 13px; font-weight: 500; }
    .skip:focus { left: 16px; z-index: 100; }
    .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); border: 0; }

    .shell { max-width: 1120px; margin: 0 auto; padding: 0 24px; }

    /* Top bar */
    .topbar { position: sticky; top: 0; z-index: 30; background: rgba(255, 255, 255, 0.86); backdrop-filter: saturate(180%) blur(10px); -webkit-backdrop-filter: saturate(180%) blur(10px); border-bottom: 1px solid var(--line); }
    .topbar-inner { max-width: 1120px; margin: 0 auto; padding: 0 24px; min-height: 60px; display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
    .brand { display: inline-flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 600; letter-spacing: -0.02em; color: var(--ink); }
    .brand-sub { color: var(--dim); font-weight: 500; }
    .nav { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: 14px; }
    .nav-link { color: var(--muted); padding: 6px 10px; border-radius: 6px; transition: background 0.12s, color 0.12s; }
    .nav-link:hover { color: var(--ink); background: var(--subtle); }
    .nav-link[aria-current="page"] { color: var(--ink); background: var(--subtle); font-weight: 500; }
    .nav-sep { width: 1px; height: 20px; background: var(--line); margin: 0 8px; }
    .user-chip { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); margin-right: 6px; }
    .avatar { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 50%; background: var(--gold-tint); color: var(--gold-ink); font-size: 11px; font-weight: 600; letter-spacing: 0.02em; border: 1px solid var(--gold-line); flex-shrink: 0; }
    .avatar-lg { width: 34px; height: 34px; font-size: 12.5px; }
    .zmark { display: block; flex-shrink: 0; }
    .zwordmark { display: block; flex-shrink: 0; }
    .brand-divider { width: 1px; height: 18px; background: var(--line-strong); display: inline-block; flex-shrink: 0; }
    .auth-emblem-wordmark { display: flex; justify-content: center; align-items: center; margin-bottom: 20px; }

    /* Type */
    .t-display { font-size: clamp(36px, 4.8vw, 54px); line-height: 1.06; letter-spacing: -0.045em; font-weight: 600; margin: 0; color: var(--ink); }
    .t-title { font-size: clamp(26px, 3vw, 32px); line-height: 1.2; letter-spacing: -0.035em; font-weight: 600; margin: 0; color: var(--ink); }
    .t-h2 { font-size: 20px; line-height: 28px; letter-spacing: -0.025em; font-weight: 600; margin: 0; color: var(--ink); }
    .t-h3 { font-size: 15px; line-height: 22px; letter-spacing: -0.01em; font-weight: 600; margin: 0; color: var(--ink); }
    .t-lede { font-size: 17px; line-height: 27px; color: var(--muted); margin: 0; max-width: 58ch; }
    .t-body { font-size: 14.5px; line-height: 23px; color: var(--muted); margin: 0; max-width: 68ch; }
    .t-compact { font-size: 13.5px; line-height: 20px; color: var(--muted); margin: 0; }
    .t-meta { font-size: 12.5px; line-height: 18px; color: var(--dim); margin: 0; }
    .t-eyebrow { font-size: 12px; line-height: 16px; font-weight: 500; color: var(--dim); letter-spacing: 0.02em; margin: 0; }
    .mono { font-family: var(--mono); font-size: 12.5px; }
    .num { font-variant-numeric: tabular-nums; }

    /* Layout */
    .section { padding: 48px 0; }
    .section + .section { border-top: 1px solid var(--line); }
    .sec-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 20px; }
    .sec-head > div { display: flex; flex-direction: column; gap: 6px; }
    .stack-1 > * + * { margin-top: 4px; }
    .stack-2 > * + * { margin-top: 8px; }
    .stack-3 > * + * { margin-top: 12px; }
    .stack-4 > * + * { margin-top: 16px; }
    .stack-6 > * + * { margin-top: 24px; }
    .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .between { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
    .settings-grid { display: grid; grid-template-columns: minmax(0, 300px) minmax(0, 1fr); gap: 40px; align-items: start; }
    .settings-grid > div:first-child { display: flex; flex-direction: column; gap: 6px; }

    /* Cards */
    .card { background: var(--card); border: 1px solid var(--line); border-radius: var(--r-card); box-shadow: var(--shadow-xs); }
    .card-pad { padding: 24px; }
    .card-pad-sm { padding: 16px 18px; }
    .card-head { padding: 16px 20px; border-bottom: 1px solid var(--line); display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .card-foot { padding: 12px 20px; border-top: 1px solid var(--line); background: var(--subtle-2); border-radius: 0 0 var(--r-card) var(--r-card); }

    /* Tiles */
    .tile { display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; border: 1px solid rgba(0, 0, 0, 0.07); box-shadow: var(--shadow-xs); flex-shrink: 0; }
    .tile-letter { font-weight: 600; color: var(--muted); }
    .tile-stack { display: inline-flex; }
    .tile-stack .tile + .tile { margin-left: -6px; box-shadow: 0 0 0 2px #fff; }

    /* Buttons */
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 7px;
      font-family: var(--sans); font-size: 14px; font-weight: 500; line-height: 1;
      height: 36px; padding: 0 14px; border-radius: var(--r-ctrl);
      border: 1px solid transparent; cursor: pointer; text-decoration: none; white-space: nowrap;
      transition: background 0.12s, border-color 0.12s, color 0.12s, box-shadow 0.12s;
    }
    .btn-primary { background: var(--primary); color: #FFFFFF; border-color: var(--primary); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.08); }
    .btn-primary:hover { background: var(--primary-hover); border-color: var(--primary-hover); color: #FFFFFF; }
    .btn-gold { background: var(--gold); color: #111111; border-color: var(--gold-deep); }
    .btn-gold:hover { background: var(--gold-deep); color: #111111; }
    .btn-secondary { background: var(--card); color: var(--fg); border-color: var(--line); box-shadow: var(--shadow-xs); }
    .btn-secondary:hover { background: var(--subtle-2); border-color: var(--line-strong); color: var(--ink); }
    .btn-ghost { background: transparent; color: var(--muted); border-color: transparent; padding: 0 10px; }
    .btn-ghost:hover { color: var(--ink); background: var(--subtle); }
    .btn-danger { background: var(--card); color: var(--err-ink); border-color: var(--err-line); box-shadow: var(--shadow-xs); }
    .btn-danger:hover { background: var(--err-tint); color: var(--err-ink); border-color: #FCA5A5; }
    .btn-sm { height: 30px; padding: 0 11px; font-size: 13px; border-radius: 7px; }
    .btn-lg { height: 42px; padding: 0 18px; font-size: 14.5px; }
    .btn-block { width: 100%; }

    /* Forms */
    .field { margin-bottom: 14px; }
    .field label, .label { display: block; font-size: 13px; font-weight: 500; color: var(--fg); margin-bottom: 6px; }
    .field-hint { font-size: 12.5px; line-height: 18px; color: var(--dim); margin: 6px 0 0; }
    input[type=text], input[type=email], input[type=password], select, textarea {
      width: 100%; background: var(--card); color: var(--ink);
      border: 1px solid var(--line-strong); border-radius: var(--r-ctrl);
      height: 38px; padding: 0 12px; font-size: 14px; font-family: var(--sans);
      box-shadow: var(--shadow-xs); transition: border-color 0.12s, box-shadow 0.12s;
    }
    input::placeholder, textarea::placeholder { color: #A1A1AA; }
    input:hover, select:hover, textarea:hover { border-color: #A1A1AA; }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--gold-deep); box-shadow: var(--ring); }
    input[readonly], textarea[readonly] { background: var(--subtle-2); color: var(--fg); }
    textarea { height: auto; padding: 10px 12px; font-family: var(--mono); font-size: 12.5px; line-height: 1.6; min-height: 120px; resize: vertical; }
    select { width: auto; padding-right: 28px; }
    .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .field-row .field { margin-bottom: 0; }
    .pw-wrap { position: relative; }
    .pw-wrap input { padding-right: 68px; }
    .pw-toggle { position: absolute; right: 5px; top: 50%; transform: translateY(-50%); height: 28px; padding: 0 10px; font-size: 12.5px; font-weight: 500; color: var(--muted); background: transparent; border: 0; border-radius: 6px; cursor: pointer; font-family: var(--sans); }
    .pw-toggle:hover { background: var(--subtle); color: var(--ink); }
    .copy-field { display: flex; gap: 8px; align-items: center; }
    .copy-field input { font-family: var(--mono); font-size: 12.5px; flex: 1; min-width: 0; }

    /* Notices */
    .notice { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; border-radius: 10px; font-size: 13.5px; line-height: 20px; border: 1px solid var(--line); background: var(--card); color: var(--fg); margin-bottom: 16px; }
    .notice-ok { border-color: var(--ok-line); background: var(--ok-tint); color: #065F46; }
    .notice-err { border-color: var(--err-line); background: var(--err-tint); color: #991B1B; }
    .notice-warn { border-color: var(--gold-line); background: var(--gold-tint-2); color: #713F12; }
    .notice-warn strong { color: #713F12; }

    /* Pills */
    .pill { display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 9px; border-radius: 999px; font-size: 12px; font-weight: 500; white-space: nowrap; border: 1px solid transparent; line-height: 1; }
    .pill .dot { width: 6px; height: 6px; }
    .pill-ok { background: var(--ok-tint); color: var(--ok-ink); border-color: #D1FAE5; }
    .pill-shared { background: var(--gold-tint); color: var(--gold-ink); border-color: var(--gold-line); }
    .pill-miss { background: var(--subtle); color: var(--muted); border-color: var(--line); }
    .pill-err { background: var(--err-tint); color: var(--err-ink); border-color: #FEE2E2; }
    .pill-gold { background: var(--gold-tint); color: var(--gold-ink); border-color: var(--gold-line); }
    .pill-dark { background: var(--primary); color: #fff; }
    .dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
    .dot-ok { background: var(--ok); }
    .dot-shared { background: var(--gold-deep); }
    .dot-miss { background: #A1A1AA; }
    .dot-err { background: var(--err); }
    .pulse { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.45); animation: pulse 2.2s infinite; }
    @keyframes pulse { 0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.45); } 70% { box-shadow: 0 0 0 6px rgba(16, 185, 129, 0); } 100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); } }
    @media (prefers-reduced-motion: reduce) { .pulse { animation: none; } }

    /* Tables */
    .table-card { background: var(--card); border: 1px solid var(--line); border-radius: var(--r-card); box-shadow: var(--shadow-xs); overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
    th, td { text-align: left; padding: 12px 16px; border-bottom: 1px solid var(--line-soft); vertical-align: middle; }
    th { font-size: 12px; font-weight: 500; color: var(--dim); background: var(--subtle-2); border-bottom: 1px solid var(--line); white-space: nowrap; }
    td { color: var(--fg); }
    tbody tr:hover td { background: #FCFCFD; }
    tr:last-child td { border-bottom: none; }
    td.right, th.right { text-align: right; }
    td code { white-space: nowrap; word-break: normal; }
    .cell-svc { display: flex; align-items: center; gap: 10px; font-weight: 500; color: var(--ink); white-space: nowrap; }
    .cell-check { display: inline-flex; gap: 8px; align-items: flex-start; color: var(--fg); }
    .cell-check svg { color: var(--ok-ink); margin-top: 3px; }
    .cell-person { display: flex; align-items: center; gap: 10px; }
    .cell-person .name { font-weight: 500; color: var(--ink); }

    /* Underline tabs */
    .tabs { display: flex; gap: 20px; border-bottom: 1px solid var(--line); margin-top: 24px; overflow-x: auto; }
    .tab { display: inline-flex; align-items: center; gap: 8px; padding: 10px 0 11px; font-size: 14px; color: var(--muted); border-bottom: 2px solid transparent; margin-bottom: -1px; white-space: nowrap; }
    .tab:hover { color: var(--ink); }
    .tab[aria-current="page"] { color: var(--ink); font-weight: 500; border-bottom-color: var(--ink); }
    .tab-count { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 18px; padding: 0 6px; border-radius: 999px; background: var(--subtle); color: var(--muted); font-size: 11.5px; font-weight: 500; }

    /* Segmented tabs (CSS only) */
    .seg { position: relative; }
    .seg-input { position: absolute; opacity: 0; pointer-events: none; }
    .seg-list { display: inline-flex; gap: 2px; padding: 3px; background: var(--subtle); border: 1px solid var(--line); border-radius: 9px; }
    .seg-list label { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; font-size: 13px; font-weight: 500; color: var(--muted); border-radius: 6px; cursor: pointer; user-select: none; }
    .seg-list label:hover { color: var(--ink); }
    .seg-panel { display: none; margin-top: 12px; }
    #osBash:checked ~ .seg-list label[for="osBash"], #osPwsh:checked ~ .seg-list label[for="osPwsh"] { background: var(--card); color: var(--ink); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08); }
    #osBash:checked ~ .seg-panel-bash, #osPwsh:checked ~ .seg-panel-pwsh { display: block; }
    #osBash:focus-visible ~ .seg-list label[for="osBash"], #osPwsh:focus-visible ~ .seg-list label[for="osPwsh"] { outline: 2px solid var(--gold-deep); outline-offset: 1px; }

    /* Setup hero */
    .hero-band { position: relative; overflow: hidden; border-bottom: 1px solid var(--line); background: var(--card); }
    .hero-band::before { content: ""; position: absolute; inset: 0; background-image: linear-gradient(to right, rgba(0, 0, 0, 0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(0, 0, 0, 0.045) 1px, transparent 1px); background-size: 44px 44px; -webkit-mask-image: radial-gradient(ellipse 70% 70% at 50% 0%, #000 30%, transparent 80%); mask-image: radial-gradient(ellipse 70% 70% at 50% 0%, #000 30%, transparent 80%); pointer-events: none; }
    .hero-band::after { content: ""; position: absolute; left: 50%; top: -220px; width: 900px; height: 440px; transform: translateX(-50%); background: radial-gradient(closest-side, rgba(245, 197, 24, 0.16), transparent); pointer-events: none; }
    .hero { position: relative; z-index: 1; padding: 64px 0 56px; display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 48px; align-items: center; }
    .eyebrow-pill { display: inline-flex; align-items: center; gap: 8px; height: 28px; padding: 0 12px 0 10px; border-radius: 999px; background: var(--card); border: 1px solid var(--line); box-shadow: var(--shadow-xs); font-size: 12.5px; font-weight: 500; color: var(--fg); }
    .eyebrow-pill:hover { border-color: var(--line-strong); }
    .eyebrow-sep { width: 1px; height: 12px; background: var(--line); }
    .eyebrow-pill .muted { color: var(--dim); display: inline-flex; align-items: center; gap: 4px; }
    .logo-strip { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding-top: 8px; }
    .logo-row { display: flex; gap: 8px; flex-wrap: wrap; }
    .stat-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .stat-card { background: var(--card); border: 1px solid var(--line); border-radius: var(--r-card); box-shadow: var(--shadow-sm); padding: 16px 18px; display: flex; flex-direction: column; gap: 4px; }
    .stat-label { font-size: 12.5px; line-height: 18px; color: var(--dim); margin: 0; font-weight: 500; }
    .stat-val { font-size: 28px; line-height: 34px; letter-spacing: -0.035em; font-weight: 600; color: var(--ink); margin: 0; font-variant-numeric: tabular-nums; }
    .stat-foot { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 2px; }

    /* Tracks */
    .track-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: stretch; }
    .track { display: flex; flex-direction: column; }
    .track-head { padding: 20px 22px 18px; display: flex; flex-direction: column; gap: 12px; border-bottom: 1px solid var(--line); }
    .track-body { padding: 20px 22px 22px; display: flex; flex-direction: column; gap: 16px; flex: 1; }
    .track-featured { border-color: #E7D9A0; box-shadow: 0 0 0 3px rgba(245, 197, 24, 0.12), var(--shadow-sm); }

    /* Numbered steps */
    .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .step { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 12px; position: relative; padding-bottom: 16px; }
    .step:last-child { padding-bottom: 0; }
    .step::before { content: ""; position: absolute; left: 13.5px; top: 30px; bottom: 2px; width: 1px; background: var(--line); }
    .step:last-child::before { display: none; }
    .step-num { width: 28px; height: 28px; border-radius: 8px; border: 1px solid var(--line-strong); background: var(--card); display: inline-flex; align-items: center; justify-content: center; font-family: var(--mono); font-size: 12px; font-weight: 600; color: var(--ink); box-shadow: var(--shadow-xs); }
    .step-title { font-size: 14px; font-weight: 600; color: var(--ink); margin: 3px 0 2px; }
    .subcard { background: var(--subtle-2); border: 1px solid var(--line); border-radius: 10px; padding: 14px; }

    /* Benchmarks */
    .legend { display: flex; gap: 18px; align-items: center; flex-wrap: wrap; font-size: 13px; color: var(--muted); }
    .swatch { width: 10px; height: 10px; display: inline-block; margin-right: 6px; vertical-align: -1px; border-radius: 3px; }
    .swatch-z { background: var(--primary); }
    .swatch-g { background: var(--line-strong); }
    .bench-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    .bench-card { padding: 20px 22px; display: flex; flex-direction: column; gap: 14px; }
    .bar-row { display: flex; flex-direction: column; gap: 7px; }
    .bar-meta { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; }
    .bar-name { color: var(--muted); }
    .bar-name-z { color: var(--ink); font-weight: 600; }
    .bar-val { font-family: var(--mono); font-size: 12.5px; color: var(--ink); font-variant-numeric: tabular-nums; text-align: right; }
    .bar-val-dim { color: var(--dim); }
    .bar-track { height: 10px; background: var(--subtle); border-radius: 999px; overflow: hidden; }
    .bar-fill { height: 100%; min-width: 8px; border-radius: 999px; }
    .bar-fill-legacy { background: var(--line-strong); }
    .bar-fill-cloud { background: var(--primary); }

    details.disclose > summary { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13.5px; font-weight: 500; color: var(--muted); user-select: none; list-style: none; }
    details.disclose > summary::-webkit-details-marker { display: none; }
    details.disclose > summary:hover { color: var(--ink); }
    details.disclose[open] > summary .chev { transform: rotate(180deg); }
    .chev { transition: transform 0.15s; }
    code { font-family: var(--mono); font-size: 12px; background: var(--subtle); border: 1px solid var(--line); padding: 1px 6px; border-radius: 5px; color: var(--ink); word-break: break-all; }
    kbd { font-family: var(--mono); font-size: 11.5px; background: var(--card); border: 1px solid var(--line-strong); border-bottom-width: 2px; padding: 1px 6px; border-radius: 5px; color: var(--ink); }

    /* Connections header */
    .page-head { padding: 36px 0 0; }
    .endpoint { display: flex; align-items: center; gap: 0; background: var(--card); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow-xs); padding: 4px 4px 4px 12px; max-width: 440px; width: 100%; }
    .endpoint-label { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 500; color: var(--dim); white-space: nowrap; padding-right: 10px; border-right: 1px solid var(--line); }
    .endpoint input { border: 0; box-shadow: none; background: transparent; height: 30px; font-family: var(--mono); font-size: 12.5px; flex: 1; min-width: 0; padding: 0 10px; }
    .endpoint input:focus { box-shadow: none; }
    .kpi-bar { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: 24px; }
    .kpi { padding: 16px 20px; display: flex; align-items: center; gap: 14px; }
    .kpi + .kpi { border-left: 1px solid var(--line); }
    .kpi-icon { width: 34px; height: 34px; border-radius: 9px; display: inline-flex; align-items: center; justify-content: center; background: var(--subtle); color: var(--muted); border: 1px solid var(--line); }
    .kpi-icon-ok { background: var(--ok-tint); color: var(--ok-ink); border-color: #D1FAE5; }
    .kpi-icon-gold { background: var(--gold-tint); color: var(--gold-ink); border-color: var(--gold-line); }
    .kpi-val { font-size: 20px; line-height: 26px; font-weight: 600; letter-spacing: -0.02em; color: var(--ink); font-variant-numeric: tabular-nums; margin: 0; }

    /* Integration cards */
    .group-label { display: flex; align-items: baseline; gap: 8px; margin: 0 0 10px; }
    .svc-list { display: flex; flex-direction: column; gap: 10px; }
    .svc-card { background: var(--card); border: 1px solid var(--line); border-radius: var(--r-card); box-shadow: var(--shadow-xs); transition: border-color 0.12s, box-shadow 0.12s; scroll-margin-top: 80px; }
    .svc-card:hover { border-color: var(--line-strong); }
    .svc-card:has(> details[open]) { box-shadow: var(--shadow-md); border-color: var(--line-strong); }
    .svc-head { display: flex; align-items: flex-start; gap: 14px; padding: 16px 18px; flex-wrap: wrap; }
    .svc-title-wrap { display: flex; flex-direction: column; gap: 4px; min-width: 220px; flex: 1; }
    .svc-meta { display: flex; align-items: center; gap: 6px 14px; flex-wrap: wrap; margin-top: 4px; }
    .svc-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; align-self: center; }
    .svc-manage > summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 18px; border-top: 1px solid var(--line-soft); cursor: pointer; font-size: 13px; font-weight: 500; color: var(--muted); user-select: none; list-style: none; border-radius: 0 0 var(--r-card) var(--r-card); }
    .svc-manage > summary::-webkit-details-marker { display: none; }
    .svc-manage > summary:hover { color: var(--ink); background: var(--subtle-2); }
    .svc-manage[open] > summary { color: var(--ink); border-radius: 0; background: var(--subtle-2); border-bottom: 1px solid var(--line-soft); }
    .svc-manage[open] > summary .chev { transform: rotate(180deg); }
    .svc-manage-body { padding: 18px; background: var(--subtle-2); border-radius: 0 0 var(--r-card) var(--r-card); }
    .divider { border-top: 1px solid var(--line); padding-top: 16px; }
    .danger-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 12px 14px; border: 1px solid var(--err-line); background: #FFFAFA; border-radius: 10px; }
    .danger-title { font-size: 13px; font-weight: 600; color: var(--err-ink); margin: 0; }

    /* Bookmarklet steps */
    .bm-steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
    .bm-step { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 8px; box-shadow: var(--shadow-xs); }
    .bm-head { display: flex; align-items: center; gap: 8px; }
    .bm-num { width: 22px; height: 22px; border-radius: 6px; background: var(--primary); color: #fff; font-family: var(--mono); font-size: 11.5px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; }
    .bm-title { font-size: 13.5px; font-weight: 600; color: var(--ink); margin: 0; }
    .drag-pill { display: inline-flex; align-items: center; gap: 8px; cursor: grab; height: 34px; padding: 0 12px 0 8px; border-radius: 8px; background: var(--gold-tint); color: var(--gold-ink); border: 1px dashed #CA8A04; font-size: 13px; font-weight: 600; align-self: flex-start; }
    .drag-pill:hover { background: #FEF08A; color: var(--gold-ink); }
    .drag-pill:active { cursor: grabbing; }
    .drag-grip { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 22px; border-radius: 5px; background: rgba(255, 255, 255, 0.7); color: #A16207; }
    .countdown { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: var(--gold-ink); background: var(--gold-tint-2); border: 1px solid var(--gold-line); border-radius: 999px; padding: 3px 9px; align-self: flex-start; font-variant-numeric: tabular-nums; }

    /* OTP */
    .otp-card { background: var(--card); border: 1px solid var(--gold-line); box-shadow: 0 0 0 3px rgba(245, 197, 24, 0.12); border-radius: 10px; padding: 16px; display: flex; flex-direction: column; gap: 12px; }
    .otp-input { font-family: var(--mono) !important; font-size: 20px !important; letter-spacing: 0.4em; text-align: center; height: 46px !important; max-width: 220px; }

    /* Reveal */
    .reveal { margin-top: 20px; padding: 16px 18px; border-radius: var(--r-card); background: var(--gold-tint-2); border: 1px solid var(--gold-line); display: flex; flex-direction: column; gap: 12px; }
    .reveal-head { display: flex; align-items: center; gap: 10px; color: #713F12; font-size: 14px; }

    /* Empty state */
    .empty { padding: 32px 20px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px; }
    .empty-icon { width: 44px; height: 44px; border-radius: 12px; background: var(--subtle); border: 1px solid var(--line); color: var(--dim); display: inline-flex; align-items: center; justify-content: center; }

    /* Radio cards */
    .radio-card { display: flex; gap: 12px; align-items: flex-start; padding: 14px 16px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); cursor: pointer; transition: border-color 0.12s, box-shadow 0.12s, background 0.12s; box-shadow: var(--shadow-xs); }
    .radio-card:hover { border-color: var(--line-strong); }
    .radio-card input { accent-color: #111111; margin-top: 3px; width: 16px; height: 16px; flex-shrink: 0; }
    .radio-card:has(input:checked) { border-color: var(--ink); box-shadow: 0 0 0 1px var(--ink); }
    .radio-icon { width: 30px; height: 30px; border-radius: 8px; background: var(--subtle); color: var(--muted); display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--line); flex-shrink: 0; }
    .scope-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 8px; margin-top: 12px; }
    .scope-opt { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); font-size: 12.5px; font-family: var(--mono); color: var(--fg); cursor: pointer; }
    .scope-opt input { accent-color: #111111; }
    .scope-opt:has(input:checked) { border-color: var(--line-strong); background: var(--subtle-2); }

    /* Auth layout */
    body.auth { min-height: 100vh; display: flex; flex-direction: column; }
    .auth-bg { position: fixed; inset: 0 0 auto 0; height: 520px; z-index: 0; pointer-events: none; }
    .auth-bg::before { content: ""; position: absolute; inset: 0; background-image: radial-gradient(rgba(0, 0, 0, 0.11) 1px, transparent 1px); background-size: 18px 18px; -webkit-mask-image: radial-gradient(ellipse 60% 75% at 50% 0%, #000 20%, transparent 75%); mask-image: radial-gradient(ellipse 60% 75% at 50% 0%, #000 20%, transparent 75%); }
    .auth-bg::after { content: ""; position: absolute; left: 50%; top: -200px; width: 760px; height: 400px; transform: translateX(-50%); background: radial-gradient(closest-side, rgba(245, 197, 24, 0.2), transparent); }
    .auth-top { position: relative; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 18px 24px; font-size: 13.5px; }
    .auth-top a { color: var(--muted); display: inline-flex; align-items: center; gap: 6px; }
    .auth-top a:hover { color: var(--ink); }
    .auth-main { position: relative; z-index: 1; flex: 1; width: 100%; max-width: 420px; margin: 0 auto; padding: 28px 20px 48px; display: flex; flex-direction: column; align-items: stretch; }
    .auth-main-wide { max-width: 480px; }
    .auth-emblem { display: flex; justify-content: center; margin-bottom: 20px; }
    .auth-emblem .zmark { box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12); border-radius: 12px; }
    .auth-title { font-size: 24px; line-height: 32px; letter-spacing: -0.03em; font-weight: 600; color: var(--ink); text-align: center; margin: 0; }
    .auth-sub { font-size: 14px; line-height: 21px; color: var(--muted); text-align: center; margin: 8px 0 0; }
    .auth-card { margin-top: 24px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; box-shadow: var(--shadow-md); padding: 24px; }
    .auth-alt { text-align: center; font-size: 13.5px; color: var(--muted); margin: 20px 0 0; }
    .auth-alt a { color: var(--ink); font-weight: 600; }
    .auth-alt a:hover { text-decoration: underline; text-underline-offset: 3px; }
    .auth-note { margin-top: 20px; padding: 14px 16px; border-radius: 10px; border: 1px dashed var(--line-strong); background-color: rgba(255, 255, 255, 0.7); background-image: radial-gradient(rgba(0, 0, 0, 0.06) 1px, transparent 1px); background-size: 10px 10px; text-align: center; font-size: 13px; color: var(--muted); }
    .auth-foot { position: relative; z-index: 1; text-align: center; padding: 20px; font-size: 12px; color: var(--dim); }
    .state-icon { width: 48px; height: 48px; margin: 0 auto 16px; border-radius: 14px; display: flex; align-items: center; justify-content: center; background: var(--gold-tint); color: var(--gold-ink); border: 1px solid var(--gold-line); }
    .bridge { display: flex; align-items: center; justify-content: center; gap: 0; margin-bottom: 20px; }
    .bridge-line { position: relative; width: 72px; height: 2px; background-image: linear-gradient(to right, var(--line-strong) 50%, transparent 50%); background-size: 8px 2px; }
    .bridge-check { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 22px; height: 22px; border-radius: 50%; background: var(--ok-tint); color: var(--ok-ink); border: 1px solid var(--ok-line); display: inline-flex; align-items: center; justify-content: center; }
    .bridge .tile { border-radius: 12px; }
    .user-badge { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--subtle-2); }
    .user-badge .email { font-size: 13.5px; font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }

    .footer { margin-top: 24px; padding: 24px 0 40px; border-top: 1px solid var(--line); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; font-size: 12.5px; color: var(--dim); }
    .footer .brand { font-size: 13px; }

    @media (max-width: 900px) {
      .hero, .track-grid, .bench-grid, .settings-grid { grid-template-columns: 1fr; }
      .hero { gap: 32px; padding: 44px 0 40px; }
      .settings-grid { gap: 16px; }
    }
    @media (max-width: 720px) {
      .bm-steps, .field-row, .kpi-bar { grid-template-columns: 1fr; }
      .kpi + .kpi { border-left: 0; border-top: 1px solid var(--line); }
      .user-chip span:last-child, .nav-sep { display: none; }
      .section { padding: 36px 0; }
      .svc-actions { width: 100%; }
      .endpoint { max-width: none; }
    }
    @media (max-width: 520px) {
      .stat-grid { grid-template-columns: 1fr; }
      .nav-link-opt { display: none; }
    }
  </style>
</head>
<body class="${variant === "auth" ? "auth" : "app"}">
  <a class="skip" href="#main">Skip to content</a>
  <div id="liveAnnounce" class="sr-only" aria-live="polite"></div>
  ${body}
  <script>
    (function () {
      var announce = document.getElementById("liveAnnounce");
      function say(msg) { if (announce) announce.textContent = msg; }
      var CHECK = '${ICONS.check}';
      document.addEventListener("click", function (ev) {
        var copyBtn = ev.target && ev.target.closest ? ev.target.closest("[data-copy-target],[data-copy-text]") : null;
        if (copyBtn) {
          var txt = copyBtn.getAttribute("data-copy-text");
          if (!txt) {
            var targetId = copyBtn.getAttribute("data-copy-target");
            var el = targetId ? document.getElementById(targetId) : null;
            txt = el ? (el.value !== undefined ? el.value : el.textContent || "") : "";
          }
          if (!copyBtn.hasAttribute("data-orig-html")) copyBtn.setAttribute("data-orig-html", copyBtn.innerHTML);
          var orig = copyBtn.getAttribute("data-orig-html") || "";
          var done = function (ok) {
            copyBtn.innerHTML = ok ? CHECK + "<span>Copied</span>" : "<span>Copy failed</span>";
            say(ok ? "Copied to clipboard" : "Copy failed, select and copy manually");
            setTimeout(function () { copyBtn.innerHTML = orig; }, 2200);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(function () { done(true); }, function () { done(false); });
          } else {
            done(false);
          }
          return;
        }
        var pwBtn = ev.target && ev.target.closest ? ev.target.closest("[data-toggle-pw]") : null;
        if (pwBtn) {
          var id = pwBtn.getAttribute("data-toggle-pw");
          var inp = id ? document.getElementById(id) : null;
          if (inp) {
            var show = inp.type === "password";
            inp.type = show ? "text" : "password";
            pwBtn.textContent = show ? "Hide" : "Show";
            pwBtn.setAttribute("aria-pressed", show ? "true" : "false");
          }
          return;
        }
        var dragLink = ev.target && ev.target.closest ? ev.target.closest("[data-drag-hint]") : null;
        if (dragLink) {
          ev.preventDefault();
          var hintId = dragLink.getAttribute("data-drag-hint");
          var hint = hintId ? document.getElementById(hintId) : null;
          if (hint) hint.hidden = false;
          return;
        }
        var confBtn = ev.target && ev.target.closest ? ev.target.closest("[data-confirm]") : null;
        if (confBtn) {
          var msg = confBtn.getAttribute("data-confirm");
          if (msg && !window.confirm(msg)) {
            ev.preventDefault();
          }
        }
      });
      document.querySelectorAll("[data-countdown-sec]").forEach(function (el) {
        var secs = Number(el.getAttribute("data-countdown-sec") || "600");
        var tick = function () {
          if (secs <= 0) { el.textContent = "Code expired, refresh page for a fresh one"; return; }
          var m = Math.floor(secs / 60);
          var s = String(secs % 60).padStart(2, "0");
          el.textContent = "Code expires in " + m + ":" + s;
          secs--;
        };
        tick();
        setInterval(tick, 1000);
      });
    })();
  </script>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
    },
  });
}

function masthead(brand: string, active: "setup" | "connections", user?: UserRecord | null): string {
  const isZenith = brand.toLowerCase() === "zenith";
  const lockup = isZenith
    ? `${zenithWordmark(22)}<span class="brand-divider" aria-hidden="true"></span><span class="brand-sub">Cloud MCP</span>`
    : `${zenithMark(28)}<span>${esc(brand)} <span class="brand-sub">Cloud MCP</span></span>`;
  return `<header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="/setup" aria-label="${esc(brand)} Cloud MCP">${lockup}</a>
      <nav class="nav" aria-label="Primary">
        <a class="nav-link" href="/setup" ${active === "setup" ? 'aria-current="page"' : ""}>Overview</a>
        <a class="nav-link nav-link-opt" href="/setup#benchmarks">Benchmarks</a>
        ${
          user
            ? `<a class="nav-link" href="/connections" ${active === "connections" ? 'aria-current="page"' : ""}>Connections</a>
               <span class="nav-sep" aria-hidden="true"></span>
               <span class="user-chip" title="Signed in as ${esc(user.email)}"><span class="avatar" aria-hidden="true">${esc(initials(user.name || user.email))}</span><span class="mono">${esc(user.email)}</span></span>
               <form method="POST" action="/logout" style="margin:0"><button class="btn btn-secondary btn-sm" type="submit" title="Signed in as ${esc(user.email)}">Sign out</button></form>`
            : `<a class="nav-link" href="/login">Sign in</a>
               <a class="btn btn-primary btn-sm" href="/signup" style="margin-left:6px">Create account</a>`
        }
      </nav>
    </div>
  </header>`;
}

function siteFooter(brand: string): string {
  const isZenith = brand.toLowerCase() === "zenith";
  const lockup = isZenith
    ? `${zenithWordmark(16)}<span class="brand-divider" style="height:13px" aria-hidden="true"></span><span class="brand-sub">Cloud MCP</span>`
    : `${zenithMark(20)}<span>${esc(brand)} <span class="brand-sub">Cloud MCP</span></span>`;
  return `<footer class="footer">
    <span class="brand">${lockup}</span>
    <span>All timestamps shown in Philippine time (Asia/Manila, GMT+8)</span>
  </footer>`;
}

function authLayout(opts: { brand: string; title: string; sub?: string; card: string; after?: string; topRight?: string; wide?: boolean; emblem?: string }): string {
  const isZenith = opts.brand.toLowerCase() === "zenith";
  const defaultEmblem = isZenith
    ? `<a class="auth-emblem-wordmark" href="/setup" aria-label="${esc(opts.brand)} Cloud MCP home">${zenithWordmark(30)}</a>`
    : `<a class="auth-emblem" href="/setup" aria-label="${esc(opts.brand)} Cloud MCP home">${zenithMark(44)}</a>`;
  return `<div class="auth-bg" aria-hidden="true"></div>
  <header class="auth-top">
    <a href="/setup"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M13 8H3M7 4L3 8l4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>${esc(opts.brand)} Cloud MCP</a>
    ${opts.topRight || ""}
  </header>
  <main id="main" class="auth-main ${opts.wide ? "auth-main-wide" : ""}">
    ${opts.emblem ?? defaultEmblem}
    <h1 class="auth-title">${opts.title}</h1>
    ${opts.sub ? `<p class="auth-sub">${opts.sub}</p>` : ""}
    <div class="auth-card">${opts.card}</div>
    ${opts.after || ""}
  </main>
  <footer class="auth-foot">All timestamps shown in Philippine time (Asia/Manila, GMT+8)</footer>`;
}

function pwField(o: { id: string; name: string; label: string; autocomplete: string; minlength?: number; autofocus?: boolean; hint?: string }): string {
  return `<div class="field">
    <label for="${esc(o.id)}">${esc(o.label)}</label>
    <div class="pw-wrap">
      <input id="${esc(o.id)}" name="${esc(o.name)}" type="password" autocomplete="${esc(o.autocomplete)}" ${o.minlength ? `minlength="${o.minlength}"` : ""} required ${o.autofocus ? "autofocus" : ""}>
      <button class="pw-toggle" type="button" data-toggle-pw="${esc(o.id)}" aria-pressed="false" aria-label="Show or hide password">Show</button>
    </div>
    ${o.hint ? `<p class="field-hint">${o.hint}</p>` : ""}
  </div>`;
}

export function renderLoginPage(opts: { brand: string; next: string; allowedDomains: string; email?: string; error?: string; info?: string }): Response {
  const firstDomain = opts.allowedDomains.split(",")[0].trim();
  return pageShell(
    `Sign in | ${opts.brand} Cloud MCP`,
    authLayout({
      brand: opts.brand,
      title: `Sign in to ${esc(opts.brand)} Cloud MCP`,
      sub: `Use your <span class="mono">@${esc(firstDomain)}</span> account to authorize ChatGPT, Claude, or your coding agent.`,
      topRight: `<a href="/signup?next=${encodeURIComponent(opts.next)}">Create account</a>`,
      card: `${opts.error ? `<div class="notice notice-err" role="alert">${esc(opts.error)}</div>` : ""}
        ${opts.info ? `<div class="notice notice-ok" role="status">${esc(opts.info)}</div>` : ""}
        <form method="POST" action="/login">
          <input type="hidden" name="next" value="${esc(opts.next)}">
          <div class="field">
            <label for="email">Work email</label>
            <input id="email" name="email" type="email" autocomplete="email" required autofocus value="${esc(opts.email || "")}" placeholder="you@${esc(firstDomain)}">
          </div>
          ${pwField({ id: "password", name: "password", label: "Password", autocomplete: "current-password" })}
          <button class="btn btn-primary btn-lg btn-block" type="submit" style="margin-top:6px">Sign in</button>
        </form>`,
      after: `<p class="auth-alt">Have an invite? <a href="/signup?next=${encodeURIComponent(opts.next)}">Create account</a></p>
        <div class="auth-note">Forgot your password? Ask a Zenith admin on Pumble for a 1-time reset link.</div>`,
    }),
    "auth",
  );
}

export function renderSignupPage(opts: {
  brand: string;
  next: string;
  allowedDomains: string;
  requireInvite: boolean;
  inviteToken?: string;
  email?: string;
  name?: string;
  error?: string;
}): Response {
  const firstDomain = opts.allowedDomains.split(",")[0].trim();
  const invitedMode = Boolean(opts.inviteToken && opts.email);
  return pageShell(
    `Create account | ${opts.brand} Cloud MCP`,
    authLayout({
      brand: opts.brand,
      title: `Create your ${esc(opts.brand)} account`,
      sub: invitedMode
        ? `Your admin invited <strong>${esc(opts.email)}</strong>. Choose a password to finish setup.`
        : `Company accounts use verified @${esc(firstDomain)} invites so teammates stay isolated.`,
      topRight: `<a href="/login?next=${encodeURIComponent(opts.next)}">Sign in</a>`,
      card: `${invitedMode ? `<div class="notice notice-warn"><span class="pill pill-gold">Invite verified</span><span>Your email is locked to this invite.</span></div>` : ""}
        ${opts.error ? `<div class="notice notice-err" role="alert">${esc(opts.error)}</div>` : ""}
        <form method="POST" action="/signup">
          <input type="hidden" name="next" value="${esc(opts.next)}">
          ${opts.inviteToken ? `<input type="hidden" name="inviteToken" value="${esc(opts.inviteToken)}">` : ""}
          <div class="field">
            <label for="name">Full name</label>
            <input id="name" name="name" type="text" autocomplete="name" required autofocus value="${esc(opts.name || "")}" placeholder="Your name">
          </div>
          <div class="field">
            <label for="email">Work email</label>
            <input id="email" name="email" type="email" autocomplete="email" required value="${esc(opts.email || "")}" ${invitedMode ? "readonly" : ""} placeholder="you@${esc(firstDomain)}">
            <p class="field-hint">Must end with @${esc(firstDomain)}.</p>
          </div>
          ${pwField({ id: "password", name: "password", label: "Password", autocomplete: "new-password", minlength: 10, hint: "Minimum 10 characters." })}
          ${
            opts.requireInvite && !invitedMode
              ? `<div class="field">
                  <label for="inviteCode">Team invite code</label>
                  <input id="inviteCode" name="inviteCode" type="text" placeholder="Ask an admin for an invite link or code">
                  <p class="field-hint">Ask a Zenith admin on Pumble for your personal invite link.</p>
                </div>`
              : ""
          }
          <button class="btn btn-primary btn-lg btn-block" type="submit" style="margin-top:6px">Create account</button>
        </form>`,
      after: `<p class="auth-alt">Already have one? <a href="/login?next=${encodeURIComponent(opts.next)}">Sign in</a></p>`,
    }),
    "auth",
  );
}

export function renderResetPasswordPage(opts: {
  brand: string;
  token?: string;
  email?: string;
  expiresAt?: string;
  expired?: boolean;
  adminContact?: string;
  error?: string;
}): Response {
  if (opts.expired || !opts.token || !opts.email) {
    return pageShell(
      `Reset link expired | ${opts.brand} Cloud MCP`,
      authLayout({
        brand: opts.brand,
        emblem: `<div class="state-icon" aria-hidden="true">${ICONS.clockLg}</div>`,
        title: "This reset link expired",
        sub: `Password reset links work once and expire after 30 minutes.`,
        card: `<div class="stack-4">
            <p class="t-compact" style="text-align:center">Ask ${esc(opts.adminContact || "a Zenith admin")} on Pumble for a fresh link, then open it within 30 minutes.</p>
            <a class="btn btn-primary btn-lg btn-block" href="/login">Back to sign in</a>
            <a class="btn btn-secondary btn-block" href="/setup">Open setup guide</a>
          </div>`,
      }),
      "auth",
    );
  }
  const expPh = opts.expiresAt ? formatPhTime(opts.expiresAt) : null;
  return pageShell(
    `Reset password | ${opts.brand} Cloud MCP`,
    authLayout({
      brand: opts.brand,
      title: "Set a new password",
      sub: `Resetting account <span class="mono">${esc(opts.email)}</span>.`,
      card: `${expPh ? `<div class="notice notice-warn">${ICONS.clock}<span>Link valid until ${esc(expPh)}.</span></div>` : ""}
        ${opts.error ? `<div class="notice notice-err" role="alert">${esc(opts.error)}</div>` : ""}
        <form method="POST" action="/reset-password">
          <input type="hidden" name="token" value="${esc(opts.token)}">
          ${pwField({ id: "password", name: "password", label: "New password", autocomplete: "new-password", minlength: 10, autofocus: true, hint: "Minimum 10 characters. Updating your password signs out older sessions and API tokens." })}
          <button class="btn btn-primary btn-lg btn-block" type="submit" style="margin-top:6px">Update password</button>
          <a class="btn btn-ghost btn-block" href="/login" style="margin-top:8px">Cancel</a>
        </form>`,
    }),
    "auth",
  );
}

function clientIconId(clientName: string): IconId | null {
  const n = clientName.toLowerCase();
  if (/chatgpt|openai/.test(n)) return "chatgpt";
  if (/claude|anthropic/.test(n)) return "claude";
  if (/codex|cursor|code|devin|opencode|t3/.test(n)) return "terminal";
  return null;
}

export function renderConsentPage(opts: {
  brand: string;
  mcpUrl: string;
  user: UserRecord;
  handle: string;
  clientName: string;
  redirectHost: string;
  requestedScopes: string[];
  allScopes: readonly string[];
  headers: Headers;
}): Response {
  const chosen = new Set(opts.requestedScopes.length ? opts.requestedScopes : opts.allScopes);
  const customCheckboxes = opts.allScopes
    .map(
      (s) =>
        `<label class="scope-opt"><input type="checkbox" name="scope" value="${esc(s)}" ${chosen.has(s) ? "checked" : ""}><span>${esc(s)}</span></label>`,
    )
    .join("");
  const clientIcon = clientIconId(opts.clientName);
  const clientTile = iconTile(clientIcon, 52, opts.clientName);
  const resp = pageShell(
    `Authorize ${opts.clientName} | ${opts.brand} Cloud MCP`,
    authLayout({
      brand: opts.brand,
      wide: true,
      emblem: `<div class="bridge" aria-hidden="true">${clientTile}<span class="bridge-line"><span class="bridge-check">${ICONS.check}</span></span>${zenithMark(52)}</div>`,
      title: `Authorize ${esc(opts.clientName)}`,
      sub: `${esc(opts.clientName)} wants to connect to ${esc(opts.brand)} Cloud MCP.`,
      card: `<div class="user-badge">
          <span class="avatar avatar-lg" aria-hidden="true">${esc(initials(opts.user.name || opts.user.email))}</span>
          <div style="min-width:0;flex:1">
            <p class="t-meta">Signed in as</p>
            <p class="email" style="margin:0">${esc(opts.user.email)}</p>
          </div>
          <span class="pill pill-ok"><span class="dot dot-ok"></span>Verified</span>
        </div>
        <form method="POST" action="/authorize/decision" class="stack-4" style="margin-top:18px">
          <input type="hidden" name="handle" value="${esc(opts.handle)}">
          <p class="label" style="margin:0">Choose access</p>
          <div class="stack-2">
            <label class="radio-card">
              <input type="radio" name="accessMode" value="full" checked>
              <div class="stack-1" style="flex:1">
                <div class="row" style="gap:8px"><span class="t-h3">Full access</span><span class="pill pill-gold">Recommended</span></div>
                <p class="t-compact">Read all 9 synced Zenith sources and take actions using only the personal logins you connect on Connections.</p>
              </div>
              <span class="radio-icon" aria-hidden="true">${ICONS.pen}</span>
            </label>
            <label class="radio-card">
              <input type="radio" name="accessMode" value="readonly">
              <div class="stack-1" style="flex:1">
                <span class="t-h3">Read only</span>
                <p class="t-compact">Let ${esc(opts.clientName)} read briefs, search Pumble, Monday, CMS, WordPress, Checkout, and Klaviyo, with all write tools blocked.</p>
              </div>
              <span class="radio-icon" aria-hidden="true">${ICONS.eye}</span>
            </label>
          </div>
          <details class="disclose">
            <summary>Advanced: customize individual scopes ${ICONS.chevron}</summary>
            <div class="subcard" style="margin-top:10px">
              <p class="t-meta">Select Custom below to pick exact scopes. Leaving all unchecked defaults safely to read-only.</p>
              <label class="scope-opt" style="margin-top:10px;max-width:260px"><input type="radio" name="accessMode" value="custom"><span>Use custom scopes below</span></label>
              <div class="scope-grid">${customCheckboxes}</div>
            </div>
          </details>
          <div class="row" style="flex-wrap:nowrap;gap:10px;padding-top:4px">
            <button class="btn btn-secondary btn-lg" type="submit" name="decision" value="deny" style="flex:1">Deny</button>
            <button class="btn btn-primary btn-lg" type="submit" name="decision" value="approve" style="flex:2">Approve connection</button>
          </div>
          <p class="t-meta row" style="gap:6px;justify-content:center">${ICONS.lock}<span>Redirects to <span class="mono">${esc(opts.redirectHost)}</span> after you decide</span></p>
        </form>`,
    }),
    "auth",
  );
  opts.headers.forEach((v, k) => resp.headers.append(k, v));
  return resp;
}

export function renderSetupWizardPage(opts: {
  brand: string;
  issuer: string;
  mcpUrl: string;
  user: UserRecord | null;
  vault: VaultSummary[];
  googleOAuthReady: boolean;
}): Response {
  const readyCount = opts.vault.filter((v) => v.connected).length;
  const agentPrompt = [
    `Set up ${opts.brand} Cloud MCP for me using ${opts.mcpUrl} (Portal: ${opts.issuer}).`,
    `Important: Do NOT assume I have Bitwarden, 1Password CLI, or owner permissions on Monday or Pumble. Never ask me to paste passwords in chat. Guide me step by step using the hosted buttons at ${opts.issuer}/connections.`,
    `First, if you have local access, scan my AI configs (Codex, Claude Code, Claude Desktop, Cursor, Devin, OpenCode, T3 Code) to check if I have any old legacy local MCP servers (pumble, monday, checkout, wordpress, amare-work) or if this is a fresh setup. Do not edit files yet.`,
    `Before changing any files, ask me in ONE short interactive batch of multiple-choice questions:`,
    `1) Which AI tools I use (Claude Desktop/web, ChatGPT web, Codex, Claude Code, Cursor, Devin, OpenCode, T3 Code).`,
    `2) Whether I only need shared Zenith reads (already active) or also want to connect my personal logins.`,
    `3) Whether to remove my old legacy local MCP servers and clean up old local profile folders.`,
    `Then automate every local config edit for me (back up files first, never print my token), walk me step by step through only the hosted portal buttons I picked, and finish by running zenith_onboarding_guide and zenith_latest_brief in Philippine time (Asia/Manila, GMT+8).`,
  ].join("\n");

  const detectCmdBash = `curl -fsSL ${opts.issuer}/install.mjs -o /tmp/zenith-install.mjs && node /tmp/zenith-install.mjs --detect-only`;
  const installCmdBash = `curl -fsSL ${opts.issuer}/install.mjs -o /tmp/zenith-install.mjs && ZENITH_MCP_TOKEN=zmcp_YOUR_TOKEN node /tmp/zenith-install.mjs`;
  const detectCmdPwsh = `irm ${opts.issuer}/install.mjs -OutFile "$env:TEMP\\zenith-install.mjs"; node "$env:TEMP\\zenith-install.mjs" --detect-only`;
  const installCmdPwsh = `irm ${opts.issuer}/install.mjs -OutFile "$env:TEMP\\zenith-install.mjs"; $env:ZENITH_MCP_TOKEN="zmcp_YOUR_TOKEN"; node "$env:TEMP\\zenith-install.mjs"`;

  const sourceIcons: Array<[IconId, string]> = [
    ["zenith_cms", "Zenith CMS"],
    ["amare_work_web", "Amare Work"],
    ["monday", "Monday.com"],
    ["pumble", "Pumble"],
    ["google_workspace", "Google Workspace"],
    ["wordpress", "WordPress"],
    ["checkout", "Amare Checkout"],
    ["klaviyo_amare", "Klaviyo"],
    ["github_amare", "GitHub"],
  ];
  const logoRow = sourceIcons.map(([id, label]) => `<span title="${esc(label)}">${iconTile(id, 30)}<span class="sr-only">${esc(label)}</span></span>`).join("");

  const check = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const dayRow = (icon: IconId, name: string, shared: string, personal: string, sharedIsPrivate = false) =>
    `<tr>
      <td><span class="cell-svc">${iconTile(icon, 26)}${name}</span></td>
      <td>${sharedIsPrivate ? `<span class="pill pill-miss">${ICONS.lock}${shared}</span>` : `<span class="cell-check">${check}<span>${shared}</span></span>`}</td>
      <td class="t-compact">${personal}</td>
    </tr>`;

  const benchCard = (o: { title: string; hint: string; delta: string; legacyLabel: string; legacyWidth: string; cloudLabel: string; cloudWidth: string }) =>
    `<div class="card bench-card">
      <div class="between" style="align-items:flex-start">
        <div class="stack-1">
          <h3 class="t-h3">${o.title}</h3>
          <p class="t-meta">${o.hint}</p>
        </div>
        <span class="pill pill-gold">${o.delta}</span>
      </div>
      <div class="bar-row">
        <div class="bar-meta"><span class="bar-name">Old local MCPs</span><span class="bar-val bar-val-dim">${o.legacyLabel}</span></div>
        <div class="bar-track"><div class="bar-fill bar-fill-legacy" style="width:${o.legacyWidth}"></div></div>
      </div>
      <div class="bar-row">
        <div class="bar-meta"><span class="bar-name bar-name-z">${esc(opts.brand)} Cloud MCP</span><span class="bar-val">${o.cloudLabel}</span></div>
        <div class="bar-track"><div class="bar-fill bar-fill-cloud" style="width:${o.cloudWidth}"></div></div>
      </div>
    </div>`;

  return pageShell(
    `Setup | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "setup", opts.user)}
    <main id="main">
      <div class="hero-band">
        <div class="shell">
          <section class="hero">
            <div class="stack-6">
              <a class="eyebrow-pill" href="#benchmarks"><span class="dot dot-ok pulse" aria-hidden="true"></span>Live on Cloudflare Workers<span class="eyebrow-sep" aria-hidden="true"></span><span class="muted">See benchmarks ${ICONS.arrow}</span></a>
              <div class="stack-4">
                <h1 class="t-display">Your AI already knows what is happening in ${esc(opts.brand)}.</h1>
                <p class="t-lede">Pumble, Monday, Zenith CMS, WordPress, Amare Checkout, Klaviyo, Amare Work, Gmail, and Drive synced in the background. Connect ChatGPT, Claude, or your coding agent in one step.</p>
              </div>
              <div class="row">
                ${
                  opts.user
                    ? `<a class="btn btn-primary btn-lg" href="/connections">Open my connections ${ICONS.arrow}</a>
                       <a class="btn btn-secondary btn-lg" href="#connect">Connect an AI app</a>`
                    : `<a class="btn btn-primary btn-lg" href="/login">Sign in to connect ${ICONS.arrow}</a>
                       <a class="btn btn-secondary btn-lg" href="#connect">See 2-minute setup</a>`
                }
              </div>
              <div class="logo-strip">
                <span class="t-eyebrow">Synced sources</span>
                <div class="logo-row">${logoRow}</div>
              </div>
            </div>
            <div class="stat-grid">
              <div class="stat-card">
                <p class="stat-label">Warm brief read</p>
                <p class="stat-val">${BENCH.briefWarmMs}</p>
                <div class="stat-foot"><span class="pill pill-gold">700x+ faster</span><span class="t-meta">vs ${BENCH.legacySeconds}</span></div>
              </div>
              <div class="stat-card">
                <p class="stat-label">Tokens per catch-up</p>
                <p class="stat-val">${BENCH.tokensPerBrief}</p>
                <div class="stat-foot"><span class="pill pill-gold">18x fewer</span><span class="t-meta">vs ${BENCH.legacyTokens}</span></div>
              </div>
              <div class="stat-card">
                <p class="stat-label">Checkout coverage</p>
                <p class="stat-val">${BENCH.checkoutPages} <span style="color:var(--dim);font-weight:500">/ ${BENCH.checkoutOffers}</span></p>
                <div class="stat-foot"><span class="t-meta">Pages and offers (old scraped 20)</span></div>
              </div>
              <div class="stat-card">
                <p class="stat-label">Sources ready now</p>
                <p class="stat-val">${readyCount} <span style="color:var(--dim);font-weight:500">of 9</span></p>
                <div class="stat-foot">${opts.user ? `<span class="pill pill-ok"><span class="dot dot-ok"></span>Shared reads active</span>` : `<span class="t-meta">Sign in to view personal vaults</span>`}</div>
              </div>
            </div>
          </section>
        </div>
      </div>

      <div class="shell">
        <section class="section" id="connect">
          <div class="sec-head">
            <div>
              <p class="t-eyebrow">Quickstart</p>
              <h2 class="t-h2">Pick how you use AI</h2>
              <p class="t-body">Shared company reads work right away once connected. No repo clone, no Bitwarden, and no Monday or Pumble owner permissions needed.</p>
            </div>
            <span class="pill pill-miss">${ICONS.clock}About 2 minutes</span>
          </div>
          <div class="track-grid">
            <div class="card track track-featured">
              <div class="track-head">
                <div class="between">
                  <span class="tile-stack">${iconTile("chatgpt", 32)}${iconTile("claude", 32)}</span>
                  <span class="pill pill-gold">Track A</span>
                </div>
                <div class="stack-1">
                  <h3 class="t-h3" style="font-size:16px">ChatGPT web, Claude web, or Claude Desktop</h3>
                  <p class="t-meta">Marketing, Copy, Ops, Leadership</p>
                </div>
                <p class="t-compact">Zero terminal commands. Paste one URL, sign in with your @amaregroup.ph account, and click Approve.</p>
              </div>
              <div class="track-body">
                <div>
                  <span class="label">MCP server URL</span>
                  ${copyField("mcpUrlInput", opts.mcpUrl, "Copy URL", { primary: true, ariaLabel: "Zenith Cloud MCP URL" })}
                </div>
                <ol class="steps">
                  <li class="step"><span class="step-num">1</span><div><p class="step-title">Open connector settings</p><p class="t-compact">In Claude or ChatGPT, go to <strong>Settings &rarr; Connectors &rarr; Add custom connector</strong>.</p></div></li>
                  <li class="step"><span class="step-num">2</span><div><p class="step-title">Paste the URL and approve</p><p class="t-compact">Sign in here and click Approve (standard OAuth 2.1).</p></div></li>
                  <li class="step"><span class="step-num">3</span><div><p class="step-title">Ask your first question</p><p class="t-compact"><code>Give me today's Zenith brief in Philippine time.</code></p></div></li>
                </ol>
              </div>
            </div>

            <div class="card track">
              <div class="track-head">
                <div class="between">
                  <span class="tile-stack">${iconTile("terminal", 32)}${iconTile("chatgpt", 32)}${iconTile("claude", 32)}</span>
                  <span class="pill pill-dark">Track B</span>
                </div>
                <div class="stack-1">
                  <h3 class="t-h3" style="font-size:16px">Codex, Claude Code, Cursor, Devin, OpenCode, T3 Code</h3>
                  <p class="t-meta">Engineering and coding agents</p>
                </div>
                <p class="t-compact">Paste this prompt into your agent. It scans for old local MCPs, configures every installed client safely, and verifies live.</p>
              </div>
              <div class="track-body">
                <div>
                  <span class="label">Setup prompt</span>
                  <textarea id="agentPromptBox" readonly aria-label="Agent setup prompt">${esc(agentPrompt)}</textarea>
                  <div class="row" style="margin-top:10px">
                    <button class="btn btn-primary btn-sm" type="button" data-copy-target="agentPromptBox">${ICONS.copy}<span>Copy setup prompt</span></button>
                    <a class="btn btn-secondary btn-sm" href="/connections">Mint personal token</a>
                  </div>
                </div>
                <div class="subcard seg">
                  <input class="seg-input" type="radio" name="osTab" id="osBash" checked>
                  <input class="seg-input" type="radio" name="osTab" id="osPwsh">
                  <div class="between" style="gap:10px">
                    <span class="t-compact" style="color:var(--ink);font-weight:500">Or run the 1-line installer</span>
                  </div>
                  <div class="seg-list" role="presentation" style="margin-top:10px">
                    <label for="osBash">macOS / Linux / Git Bash</label>
                    <label for="osPwsh">Windows PowerShell</label>
                  </div>
                  <div class="seg-panel seg-panel-bash stack-3">
                    <div><p class="t-meta" style="margin-bottom:5px">1. Read-only scan</p>${copyField("cmdDetect", detectCmdBash, "Copy")}</div>
                    <div><p class="t-meta" style="margin-bottom:5px">2. Install and verify</p>${copyField("cmdInstallBash", installCmdBash, "Copy")}</div>
                  </div>
                  <div class="seg-panel seg-panel-pwsh stack-3">
                    <div><p class="t-meta" style="margin-bottom:5px">1. Read-only scan</p>${copyField("cmdDetectPwsh", detectCmdPwsh, "Copy")}</div>
                    <div><p class="t-meta" style="margin-bottom:5px">2. Install and verify</p>${copyField("cmdInstallPwsh", installCmdPwsh, "Copy")}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="section">
          <div class="sec-head">
            <div>
              <p class="t-eyebrow">Access model</p>
              <h2 class="t-h2">What works on day one vs optional personal logins</h2>
              <p class="t-body">Every teammate reads shared company systems automatically. Connect your own account on <a class="link" href="/connections">Connections</a> only when you want private DMs, inbox, or edits under your own name.</p>
            </div>
            <a class="btn btn-secondary btn-sm" href="/connections">Open connections</a>
          </div>
          <div class="table-card">
            <table>
              <thead>
                <tr>
                  <th>System</th>
                  <th>Shared company reads (automatic)</th>
                  <th>Optional personal login (employee-ready)</th>
                </tr>
              </thead>
              <tbody>
                ${dayRow("zenith_cms", "Zenith CMS", `All ${BENCH.cmsPages} pages and ${BENCH.cmsActive} live campaigns`, "1-click Zenith Studio OAuth sign-in")}
                ${dayRow("monday", "Monday.com", `All ${BENCH.mondayItems} items on public team boards`, "Hosted browser sign-in or 1-click bookmark sync")}
                ${dayRow("pumble", "Pumble", "Team channels (never personal 1:1 DMs)", "1-click browser bookmark sync (no owner permissions)")}
                ${dayRow("wordpress", "WordPress", `All ${BENCH.wpPages} published landing pages`, "30-second WordPress Application Password")}
                ${dayRow("checkout", "Amare Checkout", `All ${BENCH.checkoutPages} pages, ${BENCH.checkoutOffers} offers, ${BENCH.checkoutSplitTests} split tests`, "Checkout Admin email and password")}
                ${dayRow("klaviyo_amare", "Klaviyo", `All ${BENCH.klaviyoCampaigns} campaigns, ${BENCH.klaviyoFlows} flows, ${BENCH.klaviyoLists} lists, ${BENCH.klaviyoSegments} segments`, "Private Klaviyo API key for writes")}
                ${dayRow("amare_work_web", "Amare Work", "Private per teammate", "Hosted SMS sign-in + automatic 30-day OAuth renewal", true)}
                ${dayRow("google_workspace", "Gmail &amp; Google Drive", "Private per teammate", opts.googleOAuthReady ? "1-click Sign in with Google" : "Direct Google OAuth (ready once admin adds Client ID)", true)}
              </tbody>
            </table>
          </div>
        </section>

        <section class="section" id="benchmarks">
          <div class="sec-head">
            <div>
              <p class="t-eyebrow">Benchmarks</p>
              <h2 class="t-h2">Old local setup vs ${esc(opts.brand)} Cloud MCP</h2>
              <p class="t-body">Production timings on Cloudflare Workers compared against the old local Chrome MCP scripts. Background sync runs on Cloudflare cron at zero AI token cost.</p>
            </div>
            <div class="legend">
              <span><span class="swatch swatch-z"></span>${esc(opts.brand)} Cloud MCP</span>
              <span><span class="swatch swatch-g"></span>Old local browser MCPs</span>
            </div>
          </div>
          <div class="bench-grid">
            ${benchCard({ title: "Agent catch-up speed", hint: "Lower is faster", delta: "700x+ faster", legacyLabel: BENCH.legacySeconds, legacyWidth: "100%", cloudLabel: `${BENCH.briefWarmMs} warm / ${BENCH.briefColdMs} cold`, cloudWidth: "2%" })}
            ${benchCard({ title: "AI tokens burned per catch-up", hint: "Lower is cheaper", delta: "18x fewer tokens", legacyLabel: BENCH.legacyTokens, legacyWidth: "100%", cloudLabel: BENCH.tokensPerBrief, cloudWidth: "6%" })}
            ${benchCard({ title: "Amare Checkout pages synced", hint: "Higher is complete", delta: "100% coverage", legacyLabel: "20 (page 1 only)", legacyWidth: "7.1%", cloudLabel: `${BENCH.checkoutPages} / ${BENCH.checkoutPages}`, cloudWidth: "100%" })}
            ${benchCard({ title: "Zenith CMS landing pages synced", hint: "Higher is complete", delta: "100% coverage", legacyLabel: "30 (stale active count)", legacyWidth: "31.2%", cloudLabel: `${BENCH.cmsPages} / ${BENCH.cmsPages} exact live`, cloudWidth: "100%" })}
          </div>

          <details class="disclose" style="margin-top:24px">
            <summary>See the full 9-source comparison table ${ICONS.chevron}</summary>
            <div class="table-card" style="margin-top:14px">
              <table>
                <thead>
                  <tr>
                    <th>Area</th>
                    <th>Old local MCP setup</th>
                    <th>${esc(opts.brand)} Cloud MCP</th>
                    <th class="right">Gain</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td><strong>Sync cadence (Manila work hours)</strong></td><td class="t-compact">Manual only</td><td>Chat every 5m, CMS/Monday/WP/Klaviyo/Google every 30m, Checkout every 4h</td><td class="right"><span class="pill pill-gold">0 AI tokens</span></td></tr>
                  <tr><td><strong>Cross-source search (FTS5 v2)</strong></td><td class="t-compact">None</td><td>${BENCH.searchWarmMs} warm across all 9 systems</td><td class="right"><span class="pill pill-gold">All-in-one</span></td></tr>
                  <tr><td><strong>Klaviyo coverage</strong></td><td class="t-compact">100 campaigns, 10 lists, 10 segments</td><td>${BENCH.klaviyoCampaigns} campaigns, ${BENCH.klaviyoFlows} flows, ${BENCH.klaviyoLists} lists, ${BENCH.klaviyoSegments} segments</td><td class="right"><span class="pill pill-gold">2.3x to 4.5x</span></td></tr>
                  <tr><td><strong>Monday.com coverage</strong></td><td class="t-compact">Missing columns, corrupted updates</td><td>${BENCH.mondayItems} items, all columns, 0 corrupted updates</td><td class="right"><span class="pill pill-gold">100% clean</span></td></tr>
                  <tr><td><strong>WordPress coverage</strong></td><td class="t-compact">Local timestamps, no delete tracking</td><td>${BENCH.wpPages} pages, UTC normalized + PHT display</td><td class="right"><span class="pill pill-gold">Exact</span></td></tr>
                  <tr><td><strong>Hosting cost (15-person team)</strong></td><td class="t-compact">Local Chrome RAM per laptop</td><td>$5/mo Cloudflare Workers Paid ($0 extra on Amare CF)</td><td class="right"><span class="pill pill-gold">Shared once</span></td></tr>
                </tbody>
              </table>
            </div>
          </details>
        </section>

        ${siteFooter(opts.brand)}
      </div>
    </main>`,
  );
}

type SyncStateLite = {
  source: string;
  status: string;
  lastSyncAt: string | null;
  newestAt: string | null;
};

type RevealItem = {
  kind: "token" | "reset_link" | "invite_link";
  label: string;
  value: string;
};

const KIND_LABELS: Record<string, string> = {
  oauth: "via OAuth",
  oauth2: "via OAuth",
  session_cookie: "via browser session",
  session_vault: "via browser sync",
  basic_auth: "via application password",
  api_token: "via API token",
  api_key: "via API key",
  pat: "via personal token",
  password: "via saved login",
  password_and_cookies: "via saved login",
  direct_token: "via session token",
};

export function renderConnectionsPage(opts: {
  brand: string;
  issuer: string;
  mcpUrl: string;
  wpUrl: string;
  cmsUrl: string;
  awUrl: string;
  checkoutUrl: string;
  pumbleWorkspaceId?: string;
  user: UserRecord;
  activeTab: "personal" | "workspace" | "team";
  editingScope: "personal" | "workspace";
  vault: VaultSummary[];
  tokens: Array<{ id: string; label: string; token_prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null }>;
  teamUsers?: UserRecord[];
  syncStates?: SyncStateLite[];
  googleOAuthReady: boolean;
  pumbleImportCode?: string;
  mondayImportCode?: string;
  smsPending?: boolean;
  revealItem?: RevealItem;
  flash?: string;
  error?: string;
}): Response {
  const byId = new Map(opts.vault.map((v) => [v.service, v]));
  const syncBySrc = new Map((opts.syncStates || []).map((s) => [s.source, s]));
  const scopeInput = `<input type="hidden" name="vaultScope" value="${esc(opts.editingScope)}">`;

  const pumbleBookmarklet = opts.pumbleImportCode
    ? "javascript:" +
      encodeURIComponent(
        `(function(){var m=location.pathname.match(/\\/workspace\\/([0-9a-f]+)/i);var ws=m?m[1]:"";var tok="",ref="",uid="";for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i)||"";var v=(localStorage.getItem(k)||"").replace(/^"|"$/g,"");if(/^(token|authtoken|auth_token|jwt)$/i.test(k)&&v.length>20)tok=v;if(/refresh/i.test(k)&&v.length>10)ref=v;if(/workspaceUserId|selfUserId/i.test(k)&&v.length>10)uid=v;}fetch("${opts.issuer}/api/me/session-import",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:"${opts.pumbleImportCode}",service:"pumble",workspaceId:ws,authToken:tok,refreshToken:ref,selfUserId:uid,cookieHeader:document.cookie})}).then(function(r){return r.json()}).then(function(d){alert(d.ok?"Pumble synced to Zenith Cloud MCP!":"Sync error: "+(d.error||"unknown"))}).catch(function(e){alert("Sync failed: "+e)})})();`,
      )
    : "";

  const mondayBookmarklet = opts.mondayImportCode
    ? "javascript:" +
      encodeURIComponent(
        `(function(){fetch("${opts.issuer}/api/me/session-import",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:"${opts.mondayImportCode}",service:"monday",cookieHeader:document.cookie})}).then(function(r){return r.json()}).then(function(d){alert(d.ok?"Monday session synced to Zenith Cloud MCP!":"Sync error: "+(d.error||"unknown"))}).catch(function(e){alert("Sync failed: "+e)})})();`,
      )
    : "";

  const syncLine = (src: string, showWhenMissing: boolean): string => {
    const s = syncBySrc.get(src);
    if (!s || !s.lastSyncAt || !showWhenMissing) return "";
    const age = formatRelativeAge(s.lastSyncAt) || "";
    const ph = formatPhTime(s.lastSyncAt) || s.lastSyncAt;
    const prefix = opts.editingScope === "workspace" ? "Shared sync" : "Workspace sync";
    const warn = s.status !== "complete" ? ` <span class="pill pill-err"><span class="dot dot-err"></span>${esc(s.status)}</span>` : "";
    return `<span class="t-meta row" style="gap:6px" title="${esc(ph)}">${ICONS.clock}<span>${prefix}: ${esc(age || ph)}</span>${warn}</span>`;
  };

  const expiryLine = (v: VaultSummary | undefined): string => {
    if (!v?.expiresAt) return "";
    const days = Math.round((Date.parse(v.expiresAt) - Date.now()) / 86400_000);
    if (!Number.isFinite(days)) return "";
    const ph = formatPhTime(v.expiresAt) || v.expiresAt;
    if (days <= 3) return `<span class="pill pill-err" title="${esc(ph)}"><span class="dot dot-err"></span>Renews in ${Math.max(0, days)}d</span>`;
    return `<span class="t-meta" title="${esc(ph)}">Session valid for ~${days}d</span>`;
  };

  const identityOf = (v: VaultSummary | undefined): string => {
    if (!v?.connected) return "";
    const m = v.meta || {};
    const who = m.email || m.username || m.userName || m.workspaceId;
    const via = KIND_LABELS[v.kind] || "";
    const parts = [who ? String(who) : "", via].filter(Boolean);
    return parts.length ? `<span class="t-meta">${esc(parts.join(" "))}</span>` : "";
  };

  const statusPill = (v: VaultSummary | undefined): { html: string; state: "connected" | "shared" | "missing" } => {
    if (!v || !v.connected) {
      return { html: '<span class="pill pill-miss"><span class="dot dot-miss"></span>Not connected</span>', state: "missing" };
    }
    if (v.scope === "workspace" && opts.editingScope === "personal") {
      return { html: '<span class="pill pill-shared"><span class="dot dot-shared"></span>Shared read active</span>', state: "shared" };
    }
    return { html: '<span class="pill pill-ok"><span class="dot dot-ok"></span>Connected</span>', state: "connected" };
  };

  const testBtn = (svc: ServiceId, v: VaultSummary | undefined) =>
    v?.connected
      ? `<form method="POST" action="/connections/test" style="margin:0">${scopeInput}<input type="hidden" name="service" value="${esc(svc)}"><button class="btn btn-secondary btn-sm" type="submit">Test live</button></form>`
      : "";

  const disconnectBtn = (svc: ServiceId, label: string, v: VaultSummary | undefined) => {
    const canDisconnect =
      v?.connected &&
      ((opts.editingScope === "workspace" && v.scope === "workspace") ||
        (opts.editingScope === "personal" && v.scope === "personal"));
    if (!canDisconnect) return "";
    return `<form method="POST" action="/connections/disconnect" style="margin:0">${scopeInput}<input type="hidden" name="service" value="${esc(svc)}"><button class="btn btn-danger btn-sm" type="submit" data-confirm="Disconnect ${esc(label)} from this vault?">Disconnect</button></form>`;
  };

  interface SvcRowDef {
    id: ServiceId;
    name: string;
    blurb: string;
    syncSrc?: string;
    needsAttention: boolean;
    html: string;
  }

  const buildServiceCard = (o: {
    id: ServiceId;
    name: string;
    blurb: string;
    syncSrc?: string;
    primaryCta?: string;
    manageBody: string;
    forceOpen?: boolean;
  }): SvcRowDef => {
    const v = byId.get(o.id);
    const pill = statusPill(v);
    const isConnected = pill.state === "connected";
    const metaItems = [
      identityOf(v),
      expiryLine(v),
      o.syncSrc ? syncLine(o.syncSrc, isConnected || pill.state === "shared") : "",
    ].filter(Boolean);
    const disconnect = disconnectBtn(o.id, o.name, v);

    const cardHtml = `<article class="svc-card" id="svc-${esc(o.id)}">
      <div class="svc-head">
        ${iconTile(o.id, 40, o.name)}
        <div class="svc-title-wrap">
          <div class="row" style="gap:8px">
            <h3 class="t-h3">${esc(o.name)}</h3>
            ${pill.html}
          </div>
          <p class="t-compact">${o.blurb}</p>
          ${metaItems.length ? `<div class="svc-meta">${metaItems.join("")}</div>` : ""}
        </div>
        <div class="svc-actions">
          ${o.primaryCta || ""}
          ${testBtn(o.id, v)}
        </div>
      </div>
      <details class="svc-manage" ${o.forceOpen ? "open" : ""}>
        <summary><span>${isConnected ? "Manage or disconnect" : `Connect ${esc(o.name)}`}</span>${ICONS.chevron}</summary>
        <div class="svc-manage-body stack-4">
          ${o.manageBody}
          ${
            disconnect
              ? `<div class="danger-row">
                  <div class="stack-1"><p class="danger-title">Danger zone</p><p class="t-meta">Remove saved ${esc(o.name)} credentials from this vault.</p></div>
                  ${disconnect}
                </div>`
              : ""
          }
        </div>
      </details>
    </article>`;

    return {
      id: o.id,
      name: o.name,
      blurb: o.blurb,
      syncSrc: o.syncSrc,
      needsAttention: !isConnected,
      html: cardHtml,
    };
  };

  const bookmarkletGuide = (serviceLabel: string, appUrl: string, snippet: string, hintId: string) => `
    <div class="bm-steps">
      <div class="bm-step">
        <div class="bm-head"><span class="bm-num">1</span><p class="bm-title">Show bookmarks bar</p></div>
        <p class="t-meta">Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> on Windows or <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> on Mac.</p>
      </div>
      <div class="bm-step">
        <div class="bm-head"><span class="bm-num">2</span><p class="bm-title">Drag to bookmarks bar</p></div>
        <a class="drag-pill" href="${esc(snippet)}" data-drag-hint="${esc(hintId)}" title="Drag me to your bookmarks bar"><span class="drag-grip">${ICONS.grip}</span>Sync ${esc(serviceLabel)}</a>
        <p id="${esc(hintId)}" class="t-meta" style="color:var(--gold-ink)" hidden>Drag this pill up to your bookmarks bar instead of clicking it here.</p>
      </div>
      <div class="bm-step">
        <div class="bm-head"><span class="bm-num">3</span><p class="bm-title">Open ${esc(serviceLabel)}, click bookmark</p></div>
        <a class="btn btn-secondary btn-sm" href="${esc(appUrl)}" target="_blank" rel="noreferrer" style="align-self:flex-start">Open ${esc(serviceLabel)} ${ICONS.arrow}</a>
        <span class="countdown">${ICONS.clock}<span data-countdown-sec="600">Code expires in 10:00</span></span>
      </div>
    </div>`;

  const cmsV = byId.get("zenith_cms");
  const awV = byId.get("amare_work_web");
  const monV = byId.get("monday");
  const googleV = byId.get("google_workspace");
  const wpV = byId.get("wordpress");
  const chkV = byId.get("checkout");
  const ghV = byId.get("github_amare");

  const cards: SvcRowDef[] = [
    buildServiceCard({
      id: "zenith_cms",
      name: "Zenith CMS",
      blurb: "Official 1-click OAuth sign-in using your normal Zenith Studio editor account.",
      syncSrc: "cms",
      primaryCta: `<a class="btn ${cmsV?.scope === opts.editingScope ? "btn-secondary" : "btn-primary"} btn-sm" href="/connect/zenith-cms/start?scope=${esc(opts.editingScope)}">${cmsV?.scope === opts.editingScope ? "Reconnect OAuth" : "Sign in with Zenith CMS"}</a>`,
      manageBody: `<form method="POST" action="/connections/save">
        ${scopeInput}<input type="hidden" name="service" value="zenith_cms">
        <div class="field"><label>Or paste a Personal Access Token</label><input type="password" name="accessToken" placeholder="emdash_..." required></div>
        <button class="btn btn-secondary btn-sm" type="submit">Save token</button>
      </form>`,
    }),
    buildServiceCard({
      id: "amare_work_web",
      name: "Amare Work",
      blurb: `Hosted SMS login against <span class="mono">${esc(opts.awUrl)}</span> with automatic 30-day OAuth renewal.`,
      syncSrc: "amare",
      forceOpen: Boolean(opts.smsPending),
      manageBody: `<form method="POST" action="/connect/amare-work/sms-start" class="stack-3">
          ${scopeInput}
          <div class="field-row">
            <div class="field"><label>Email</label><input type="email" name="email" value="${esc(opts.user.email)}" required></div>
            <div class="field"><label>Password</label><input type="password" name="password" placeholder="Leave blank if already saved"></div>
          </div>
          <div class="row">
            <button class="btn ${awV?.scope === opts.editingScope ? "btn-secondary" : "btn-primary"} btn-sm" type="submit">1. Send SMS code</button>
            <a class="btn btn-secondary btn-sm" href="/connect/amare-work/start?scope=${esc(opts.editingScope)}">Or OAuth sign-in</a>
          </div>
        </form>
        ${
          opts.smsPending
            ? `<form method="POST" action="/connect/amare-work/sms-verify" class="otp-card">
                ${scopeInput}
                <div class="row" style="gap:8px"><span class="bm-num">2</span><p class="bm-title">Enter the 6-digit code we sent by SMS</p></div>
                <div class="row">
                  <input class="otp-input" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="000000" required autofocus aria-label="6-digit SMS code">
                  <button class="btn btn-primary" type="submit">Verify SMS code</button>
                </div>
              </form>`
            : `<details class="disclose"><summary>Already received a 6-digit SMS code? ${ICONS.chevron}</summary>
                <form method="POST" action="/connect/amare-work/sms-verify" class="row" style="margin-top:10px">
                  ${scopeInput}
                  <input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="6-digit SMS code" required style="max-width:200px" aria-label="6-digit SMS code">
                  <button class="btn btn-secondary btn-sm" type="submit">Verify SMS code</button>
                </form>
              </details>`
        }`,
    }),
    buildServiceCard({
      id: "monday",
      name: "Monday.com",
      blurb: "Sign in with your normal Monday email/password, or use the 1-click bookmark if you sign in with Google.",
      syncSrc: "monday",
      manageBody: `<form method="POST" action="/connect/monday/login" class="stack-3">
          ${scopeInput}
          <div class="field-row">
            <div class="field"><label>Monday email</label><input type="email" name="email" value="${esc(opts.user.email)}" required></div>
            <div class="field"><label>Monday password</label><input type="password" name="password" placeholder="Your Monday password" required></div>
          </div>
          <button class="btn ${monV?.scope === opts.editingScope ? "btn-secondary" : "btn-primary"} btn-sm" type="submit">Sign in to Monday</button>
        </form>
        <div class="divider stack-3">
          <p class="t-compact" style="color:var(--ink);font-weight:500">Sign in with Google on Monday? Use the 1-click sync bookmark:</p>
          ${bookmarkletGuide("Monday", "https://tryzenith.monday.com", mondayBookmarklet, "monDragHint")}
        </div>
        <details class="disclose">
          <summary>Or save a Personal API v2 Token ${ICONS.chevron}</summary>
          <form method="POST" action="/connections/save" style="margin-top:10px">
            ${scopeInput}<input type="hidden" name="service" value="monday">
            <div class="field"><label>Monday API v2 Token</label><input type="password" name="apiToken" placeholder="eyJhbGci..." required></div>
            <button class="btn btn-secondary btn-sm" type="submit">Save token</button>
          </form>
        </details>`,
    }),
    buildServiceCard({
      id: "pumble",
      name: "Pumble",
      blurb: "No workspace owner permissions needed. Sync your own signed-in Pumble tab with one bookmark click.",
      syncSrc: "pumble",
      manageBody: `${bookmarkletGuide("Pumble", "https://app.pumble.com", pumbleBookmarklet, "pumDragHint")}
        <details class="disclose">
          <summary>Or paste a Pumble API key manually ${ICONS.chevron}</summary>
          <form method="POST" action="/connections/save" style="margin-top:10px">
            ${scopeInput}<input type="hidden" name="service" value="pumble">
            <div class="field-row" style="margin-bottom:12px">
              <div class="field"><label>Workspace ID</label><input type="text" name="workspaceId" value="${esc(opts.pumbleWorkspaceId || "")}" required></div>
              <div class="field"><label>API key</label><input type="password" name="apiKey" placeholder="Pumble API key"></div>
            </div>
            <button class="btn btn-secondary btn-sm" type="submit">Save API key</button>
          </form>
        </details>`,
    }),
  ];

  if (opts.editingScope === "personal") {
    cards.push(
      buildServiceCard({
        id: "google_workspace",
        name: "Google Workspace (Gmail & Drive)",
        blurb: "Direct official Google OAuth 2.0 for your private Gmail and Google Drive. Zero third-party middleware.",
        syncSrc: "gmail",
        primaryCta: opts.googleOAuthReady
          ? `<form method="POST" action="/connect/google/start" style="margin:0"><button class="btn ${googleV?.connected ? "btn-secondary" : "btn-primary"} btn-sm" type="submit">${googleV?.connected ? "Reconnect Google" : "Sign in with Google"}</button></form>`
          : '<span class="pill pill-miss">Waiting for admin Google OAuth Client ID</span>',
        manageBody: opts.googleOAuthReady
          ? `<p class="t-compact">Click <strong>Sign in with Google</strong> above to connect your <span class="mono">${esc(opts.user.email)}</span> inbox and Drive.</p>`
          : opts.user.role === "admin"
            ? `<p class="t-compact">Admin setup (1 time): create a Google Cloud Web OAuth Client ID with redirect URI <code>${esc(opts.issuer)}/connect/google/callback</code>, then set <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> on the auth and mcp workers.</p>`
            : `<p class="t-compact">Your Zenith admin has not enabled direct Google OAuth yet. Ask them to add the Google Cloud OAuth Client ID.</p>`,
      }),
    );
  }

  cards.push(
    buildServiceCard({
      id: "wordpress",
      name: "WordPress",
      blurb: "Shared reads cover all 103 published pages. Save your personal Application Password to publish edits under your name.",
      syncSrc: "wordpress",
      manageBody: `<form method="POST" action="/connections/save" class="stack-3">
        ${scopeInput}<input type="hidden" name="service" value="wordpress">
        <div class="field-row">
          <div class="field"><label>WordPress username</label><input type="text" name="username" value="${esc(String(wpV?.meta?.username || ""))}" placeholder="your-wp-username" required></div>
          <div class="field"><label>Application Password</label><input type="password" name="password" placeholder="xxxx xxxx xxxx xxxx xxxx xxxx" required></div>
        </div>
        <div class="between">
          <button class="btn btn-secondary btn-sm" type="submit">Save WordPress login</button>
          <a class="t-meta link" href="${esc(opts.wpUrl)}/wp-admin/profile.php#application-passwords-section" target="_blank" rel="noreferrer">Create Application Password &rarr;</a>
        </div>
      </form>`,
    }),
    buildServiceCard({
      id: "checkout",
      name: "Amare Checkout Admin",
      blurb: "Shared reads cover all 282 pages, 144 offers, and 3 split tests. Connect your own login only if you edit offers or prices.",
      syncSrc: "checkout",
      manageBody: `<form method="POST" action="/connections/save" class="stack-3">
        ${scopeInput}<input type="hidden" name="service" value="checkout">
        <div class="field-row">
          <div class="field"><label>Checkout email</label><input type="email" name="email" value="${esc(String(chkV?.meta?.email || opts.user.email))}" required></div>
          <div class="field"><label>Checkout password</label><input type="password" name="password" required></div>
        </div>
        <button class="btn btn-secondary btn-sm" type="submit">Save Checkout login</button>
      </form>`,
    }),
    buildServiceCard({
      id: "klaviyo_amare",
      name: "Klaviyo",
      blurb: "Shared reads cover all 226 campaigns, 20 flows, 13 lists, and 45 segments. Save a Private API Key for edits.",
      syncSrc: "klaviyo",
      manageBody: `<form method="POST" action="/connections/save">
        ${scopeInput}<input type="hidden" name="service" value="klaviyo_amare">
        <div class="field"><label>Private API Key</label><input type="password" name="apiKey" placeholder="pk_..." required></div>
        <div class="between">
          <button class="btn btn-secondary btn-sm" type="submit">Save Klaviyo key</button>
          <a class="t-meta link" href="https://www.klaviyo.com/settings/account/api-keys" target="_blank" rel="noreferrer">Open Klaviyo API keys &rarr;</a>
        </div>
      </form>`,
    }),
    buildServiceCard({
      id: "github_amare",
      name: "GitHub",
      blurb: "Personal Fine-Grained Token for repo, PR, and workflow tools.",
      manageBody: `<form method="POST" action="/connections/save" class="stack-3">
        ${scopeInput}<input type="hidden" name="service" value="github_amare">
        <div class="field-row">
          <div class="field"><label>GitHub username</label><input type="text" name="username" value="${esc(String(ghV?.meta?.username || ""))}" placeholder="your-github-handle"></div>
          <div class="field"><label>Personal Access Token</label><input type="password" name="token" placeholder="github_pat_..." required></div>
        </div>
        <div class="between">
          <button class="btn btn-secondary btn-sm" type="submit">Save GitHub token</button>
          <a class="t-meta link" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Create GitHub token &rarr;</a>
        </div>
      </form>`,
    }),
  );

  const needsSetup = cards.filter((c) => c.needsAttention);
  const alreadyConnected = cards.filter((c) => !c.needsAttention);

  const activeTokens = opts.tokens.filter((t) => !t.revoked_at);
  const tokenRows = activeTokens
    .map(
      (t) => `<tr>
        <td><span class="cell-svc">${iconTile("terminal", 26)}${esc(t.label)}</span></td>
        <td><code>${esc(t.token_prefix)}...</code></td>
        <td class="mono num">${esc(t.created_at.slice(0, 10))}</td>
        <td class="t-meta">${t.last_used_at ? esc(formatRelativeAge(t.last_used_at) || t.last_used_at.slice(0, 10)) : "Never"}</td>
        <td class="right"><form method="POST" action="/tokens/revoke" style="margin:0"><input type="hidden" name="tokenId" value="${esc(t.id)}"><button class="btn btn-danger btn-sm" type="submit" data-confirm="Revoke token '${esc(t.label)}'? Any agent using it will stop working immediately.">Revoke</button></form></td>
      </tr>`,
    )
    .join("");

  const revealBanner = opts.revealItem
    ? `<div class="reveal" role="status">
        <div class="reveal-head"><span class="kpi-icon kpi-icon-gold" aria-hidden="true">${ICONS.key}</span><div><strong>${esc(opts.revealItem.label)}</strong><p class="t-meta" style="color:#92400E">Shown once. It will not appear again on refresh.</p></div></div>
        ${copyField("revealVal", opts.revealItem.value, "Copy", { primary: true, ariaLabel: opts.revealItem.label })}
        ${opts.revealItem.kind === "token" ? copyField("revealEnvLine", "ZENITH_MCP_TOKEN=" + opts.revealItem.value, "Copy env var", { ariaLabel: "Environment variable line" }) : ""}
      </div>`
    : "";

  const teamCount = opts.teamUsers?.length ?? 0;
  const adminNavTabs =
    opts.user.role === "admin"
      ? `<nav class="tabs" aria-label="Vault scope">
          <a class="tab" href="/connections?scope=personal" ${opts.activeTab === "personal" ? 'aria-current="page"' : ""}>My connections</a>
          <a class="tab" href="/connections?scope=workspace" ${opts.activeTab === "workspace" ? 'aria-current="page"' : ""}>Shared workspace (admin)</a>
          <a class="tab" href="/connections?scope=team" ${opts.activeTab === "team" ? 'aria-current="page"' : ""}>Team (${teamCount})</a>
        </nav>`
      : "";

  const workspaceBanner =
    opts.activeTab === "workspace"
      ? `<div class="notice notice-warn" style="margin-top:20px;margin-bottom:0">${ICONS.shield}<span><strong>Shared company vault:</strong> credentials saved here power background sync and shared reads for every teammate on ${esc(opts.brand)}.</span></div>`
      : "";

  const kpiBar =
    opts.activeTab === "team" && opts.teamUsers
      ? `<div class="card kpi-bar">
          <div class="kpi"><span class="kpi-icon" aria-hidden="true">${ICONS.users}</span><div><p class="t-meta">Members</p><p class="kpi-val">${opts.teamUsers.length}</p></div></div>
          <div class="kpi"><span class="kpi-icon kpi-icon-gold" aria-hidden="true">${ICONS.shield}</span><div><p class="t-meta">Admins</p><p class="kpi-val">${opts.teamUsers.filter((u) => u.role === "admin").length}</p></div></div>
          <div class="kpi"><span class="kpi-icon kpi-icon-ok" aria-hidden="true">${ICONS.check}</span><div><p class="t-meta">Active</p><p class="kpi-val">${opts.teamUsers.filter((u) => u.status === "active").length}</p></div></div>
        </div>`
      : opts.activeTab !== "team"
        ? `<div class="card kpi-bar">
            <div class="kpi"><span class="kpi-icon kpi-icon-ok" aria-hidden="true">${ICONS.plug}</span><div><p class="t-meta">Connected</p><p class="kpi-val">${alreadyConnected.length}</p></div></div>
            <div class="kpi"><span class="kpi-icon" aria-hidden="true">${ICONS.grid}</span><div><p class="t-meta">Available to connect</p><p class="kpi-val">${needsSetup.length}</p></div></div>
            <div class="kpi"><span class="kpi-icon kpi-icon-gold" aria-hidden="true">${ICONS.shield}</span><div><p class="t-meta">Encryption</p><p class="kpi-val" style="font-size:15px">AES-256-GCM</p></div></div>
          </div>`
        : "";

  const teamSection =
    opts.activeTab === "team" && opts.user.role === "admin" && opts.teamUsers
      ? `<section class="section">
          <div class="settings-grid">
            <div>
              <h2 class="t-h2">Invite a teammate</h2>
              <p class="t-compact">Generate a verified 7-day single-use invite link for an <span class="mono">@amaregroup.ph</span> email and send it to them on Pumble.</p>
            </div>
            <form method="POST" action="/admin/users/invite-link" class="card card-pad-sm row">
              <span class="kpi-icon" aria-hidden="true">${ICONS.mail}</span>
              <input type="email" name="email" placeholder="teammate@amaregroup.ph" required style="flex:1;min-width:200px" aria-label="Teammate email">
              <select name="role" aria-label="Role">
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </select>
              <button class="btn btn-primary btn-sm" type="submit" style="height:38px">Generate invite link</button>
            </form>
          </div>
        </section>
        <section class="section">
          <div class="sec-head">
            <div>
              <h2 class="t-h2">Team members</h2>
              <p class="t-compact">Disabling a teammate immediately revokes their browser session, personal API tokens, and OAuth grants.</p>
            </div>
          </div>
          <div class="table-card">
            <table>
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th class="right">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${opts.teamUsers
                  .map(
                    (u) => `<tr>
                      <td><div class="cell-person"><span class="avatar avatar-lg" aria-hidden="true">${esc(initials(u.name || u.email))}</span><div><div class="name">${esc(u.name)}</div><div class="t-meta mono">${esc(u.email)}</div></div></div></td>
                      <td>${u.role === "admin" ? '<span class="pill pill-gold">admin</span>' : '<span class="pill pill-miss">member</span>'}</td>
                      <td>${u.status === "active" ? '<span class="pill pill-ok"><span class="dot dot-ok"></span>active</span>' : '<span class="pill pill-err"><span class="dot dot-err"></span>disabled</span>'}</td>
                      <td class="right">
                        ${
                          u.id !== opts.user.id
                            ? `<div class="row" style="justify-content:flex-end;gap:6px">
                                <form method="POST" action="/admin/users/reset-link" style="margin:0">
                                  <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                  <button class="btn btn-secondary btn-sm" type="submit">Reset link</button>
                                </form>
                                <form method="POST" action="/admin/users/update" style="margin:0">
                                  <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                  <input type="hidden" name="role" value="${u.role === "admin" ? "member" : "admin"}">
                                  <button class="btn btn-secondary btn-sm" type="submit">${u.role === "admin" ? "Demote" : "Make admin"}</button>
                                </form>
                                <form method="POST" action="/admin/users/update" style="margin:0">
                                  <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                  <input type="hidden" name="status" value="${u.status === "active" ? "disabled" : "active"}">
                                  <button class="btn ${u.status === "active" ? "btn-danger" : "btn-secondary"} btn-sm" type="submit" data-confirm="${u.status === "active" ? `Disable ${esc(u.email)} and revoke all their tokens and sessions?` : `Re-enable ${esc(u.email)}?`}">${u.status === "active" ? "Disable" : "Re-enable"}</button>
                                </form>
                              </div>`
                            : '<span class="pill pill-miss">Current session</span>'
                        }
                      </td>
                    </tr>`,
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </section>`
      : "";

  const tokensSection =
    opts.activeTab === "personal"
      ? `<section class="section">
          <div class="settings-grid">
            <div>
              <h2 class="t-h2">Coding-agent API tokens</h2>
              <p class="t-compact">Only needed for Codex, Claude Code, Cursor, Devin, OpenCode, or T3 Code. ChatGPT web and Claude web sign in automatically via OAuth.</p>
              <p class="t-meta">Copy a new token right away. It is shown only once.</p>
            </div>
            <div class="card">
              <form method="POST" action="/tokens/create" class="card-head" style="justify-content:flex-start">
                <input name="label" type="text" placeholder="Device label (e.g. macbook-codex)" style="flex:1;min-width:200px;max-width:360px" required aria-label="Token label">
                <button class="btn btn-primary" type="submit" style="height:38px">Create token</button>
              </form>
              ${
                activeTokens.length > 0
                  ? `<div style="overflow-x:auto"><table><thead><tr><th>Label</th><th>Prefix</th><th>Created</th><th>Last used</th><th class="right">Action</th></tr></thead><tbody>${tokenRows}</tbody></table></div>`
                  : `<div class="empty"><span class="empty-icon" aria-hidden="true">${ICONS.key}</span><p class="t-h3" style="font-size:14px">No personal tokens yet</p><p class="t-meta">Create one to connect a coding agent.</p></div>`
              }
            </div>
          </div>
        </section>`
      : "";

  const servicesBody =
    opts.activeTab === "team"
      ? teamSection
      : `
        ${
          needsSetup.length > 0
            ? `<section class="section" style="padding-bottom:12px">
                <div class="sec-head" style="margin-bottom:14px">
                  <div>
                    <h2 class="t-h2">Available to connect <span style="color:var(--dim);font-weight:500">(${needsSetup.length})</span></h2>
                    <p class="t-compact">Optional personal connections for private DMs, inbox, or making edits under your own name.</p>
                  </div>
                </div>
                <div class="svc-list">${needsSetup.map((c) => c.html).join("")}</div>
              </section>`
            : ""
        }
        ${
          alreadyConnected.length > 0
            ? `<section class="section" style="padding-bottom:12px">
                <div class="sec-head" style="margin-bottom:14px">
                  <div>
                    <h2 class="t-h2">Connected <span style="color:var(--dim);font-weight:500">(${alreadyConnected.length})</span></h2>
                    <p class="t-compact">Click Test live anytime to verify a session, or expand Manage to update or disconnect it.</p>
                  </div>
                </div>
                <div class="svc-list">${alreadyConnected.map((c) => c.html).join("")}</div>
              </section>`
            : ""
        }
        ${tokensSection}`;

  return pageShell(
    `Connections | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "connections", opts.user)}
    <main id="main" class="shell">
      <section class="page-head">
        <div class="between" style="align-items:flex-end">
          <div class="stack-1">
            <p class="t-eyebrow">Settings</p>
            <h1 class="t-title">${opts.activeTab === "team" ? "Team" : "Connections"}</h1>
            <p class="t-compact">${
              opts.activeTab === "workspace"
                ? "Manage the shared company credentials that power background sync for the whole team."
                : opts.activeTab === "team"
                  ? "Invite teammates, issue 1-time reset links, and manage access."
                  : `${alreadyConnected.length} connected, ${needsSetup.length} available to connect. Every credential is encrypted with AES-256-GCM.`
            }</p>
          </div>
          <div class="endpoint">
            <span class="endpoint-label"><span class="dot dot-ok" aria-hidden="true"></span>MCP endpoint</span>
            <input id="connMcpUrl" type="text" readonly value="${esc(opts.mcpUrl)}" aria-label="MCP Endpoint URL">
            <button class="btn btn-secondary btn-sm" type="button" data-copy-target="connMcpUrl" aria-label="Copy MCP URL">${ICONS.copy}<span>Copy</span></button>
          </div>
        </div>
        ${adminNavTabs}
        ${workspaceBanner}
        ${opts.flash ? `<div class="notice notice-ok" role="status" style="margin-top:20px;margin-bottom:0">${ICONS.check}<span>${esc(opts.flash)}</span></div>` : ""}
        ${opts.error ? `<div class="notice notice-err" role="alert" style="margin-top:20px;margin-bottom:0">${esc(opts.error)}</div>` : ""}
        ${revealBanner}
        ${kpiBar}
      </section>

      ${servicesBody}

      ${siteFooter(opts.brand)}
    </main>`,
  );
}
