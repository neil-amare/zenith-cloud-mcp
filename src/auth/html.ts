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
    bg: "#FFFFFF",
    viewBox: "0 0 182 50",
    scale: 0.84,
    svg: '<path d="M0 49.4211V42.8258L15.0221 24.3323H0.356997V17.8701H24.5622V23.9755L9.1831 42.8258H24.8728V49.4211H0Z" fill="#14141b"/><path d="M34.2778 49.4211V17.8701H55.4959V24.3323H41.6335V30.2582H54.7396V36.3636H41.6335V42.9145H56.2987V49.4211H34.2778Z" fill="#14141b"/><path d="M87.0993 17.8701L87.2788 38.4585H87.1436L74.4854 17.8701H65.7924V49.4191H73.1925L73.013 28.7884H73.1481L83.7108 45.943L85.0521 48.1246L93.3275 41.6846L94.4994 42.4488V17.8701H87.0993Z" fill="#14141b"/><path d="M105.465 17.8701V37.5129L108.39 34.184L113.132 38.2549V17.8701H105.465Z" fill="#14141b"/><path d="M137.603 24.3767V49.4211H129.981V24.3767H121.066V17.8701H146.518V24.3767H137.603Z" fill="#14141b"/><path d="M174.378 49.4211V36.2305H162.075V49.4211H154.453V17.8701H162.075V29.8126H174.378V17.8701H182V49.4211H174.378Z" fill="#14141b"/><path d="M129.899 49.4187H126.139L113.132 38.2545L108.39 34.1836L105.465 37.5125L98.7107 45.2026L94.4994 42.4484L93.3275 41.6842L85.0521 48.1243L85.8508 49.4187H79.2413L83.7108 45.9426L93.3275 38.4581L94.4994 39.2223L98.7107 41.9786L105.465 34.2864L108.39 30.9575L113.132 35.0284L129.899 49.4187Z" fill="#e8c34a"/><path d="M126.139 49.4187H85.8508L85.0521 48.1243L93.3275 41.6842L94.4994 42.4484L98.7107 45.2026L105.465 37.5125L108.39 34.1836L113.132 38.2545L126.139 49.4187Z" fill="#C5930E"/><path d="M115.782 6.90329C115.782 10.4842 112.88 13.3857 109.298 13.3857C105.716 13.3857 102.813 10.4822 102.813 6.90329C102.813 3.32436 105.718 0.420898 109.298 0.420898C112.878 0.420898 115.782 3.32235 115.782 6.90329Z" fill="#C5930E"/>',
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
    bg: "#18181B",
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
  const radius = Math.max(4, Math.round(size * 0.24));
  if (!g) {
    const letter = (fallbackLabel || "?").trim().charAt(0).toUpperCase() || "?";
    return `<span class="tile" style="width:${size}px;height:${size}px;border-radius:${radius}px;background:#F4F4F5" aria-hidden="true"><span class="tile-letter" style="font-size:${Math.round(size * 0.42)}px">${esc(letter)}</span></span>`;
  }
  const vb = g.viewBox || "0 0 24 24";
  const dim = Math.round(size * (g.scale ?? 0.66));
  return `<span class="tile" style="width:${size}px;height:${size}px;border-radius:${radius}px;background:${g.bg}" aria-hidden="true"><svg viewBox="${vb}" width="${dim}" height="${dim}">${g.svg}</svg></span>`;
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
  key: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="8" cy="15" r="4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M11 12l8-8M16 7l2.5 2.5M14 9l2 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  lock: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  shield: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.8l5 1.9v4c0 3.2-2.1 5.6-5 6.6-2.9-1-5-3.4-5-6.6v-4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.8 8l1.6 1.6 2.9-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  clockLg: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  mail: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="3.5" width="12" height="9" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.6 4.5L8 8.6l5.4-4.1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  terminal: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4.8 6.4l1.8 1.6-1.8 1.6M8.6 10h2.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

function initials(nameOrEmail: string): string {
  const base = String(nameOrEmail || "").split("@")[0].replace(/[._-]+/g, " ").trim();
  const parts = base.split(/\s+/).filter(Boolean);
  const out = parts.length >= 2 ? parts[0][0] + parts[1][0] : base.slice(0, 2);
  return (out || "?").toUpperCase();
}

function copyField(id: string, value: string, label: string, opts: { primary?: boolean; ariaLabel?: string } = {}): string {
  return `<div class="copy-field">
    <input id="${esc(id)}" type="text" readonly spellcheck="false" value="${esc(value)}" aria-label="${esc(opts.ariaLabel || label)}">
    <button class="btn ${opts.primary ? "btn-primary" : "btn-secondary"} btn-xs" type="button" data-copy-target="${esc(id)}">${ICONS.copy}<span>${esc(label)}</span></button>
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
      --canvas: #FAFAFA;
      --surface: #FFFFFF;
      --sunken: #FAFAFA;
      --hover: #F7F7F8;
      --chip: #F4F4F5;
      --ink: #111111;
      --muted: #666666;
      --dim: #8E8E93;
      --faint: #A1A1AA;
      --line: #EAEAEA;
      --line-ctrl: #E4E4E7;
      --line-row: #F1F1F3;
      --line-strong: #D4D4D8;
      --gold: #C5930E;
      --gold-soft: rgba(197, 147, 14, 0.16);
      --ok: #16A34A;
      --err: #DC2626;
      --err-ink: #B42318;
      --shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
      --sans: 'Geist', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      --mono: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    html { background: var(--canvas); -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; text-rendering: optimizeLegibility; }
    body { margin: 0; font-family: var(--sans); font-size: 14px; line-height: 1.55; color: var(--ink); background: var(--canvas); }
    p, h1, h2, h3, ol, ul { margin: 0; }
    a { color: inherit; text-decoration: none; }
    a.link { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--line-strong); }
    a.link:hover { text-decoration-color: var(--ink); }
    strong { font-weight: 600; color: var(--ink); }
    svg { flex-shrink: 0; }
    :focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
    ::selection { background: rgba(197, 147, 14, 0.2); }

    .skip { position: absolute; left: -9999px; top: 8px; background: var(--ink); color: #fff; padding: 8px 12px; border-radius: 6px; font-size: 13px; font-weight: 500; }
    .skip:focus { left: 16px; z-index: 100; }
    .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); border: 0; white-space: nowrap; }
    .shell { max-width: 920px; margin: 0 auto; padding: 0 24px; }
    .ink { color: var(--ink); }
    .mono { font-family: var(--mono); font-size: 12.5px; }
    .num { font-variant-numeric: tabular-nums; }
    .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .between { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .stack-1 > * + * { margin-top: 2px; }
    .stack-2 > * + * { margin-top: 8px; }
    .stack-3 > * + * { margin-top: 12px; }
    .stack-4 > * + * { margin-top: 16px; }

    /* Header */
    .topbar { position: sticky; top: 0; z-index: 30; background: var(--surface); border-bottom: 1px solid var(--line); }
    .topbar-inner { max-width: 920px; margin: 0 auto; padding: 0 24px; height: 56px; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
    .brand { display: inline-flex; align-items: center; gap: 10px; font-size: 13.5px; font-weight: 500; color: var(--ink); }
    .brand-sub { color: var(--dim); font-weight: 400; }
    .brand-divider { width: 1px; height: 14px; background: var(--line-strong); display: inline-block; flex-shrink: 0; }
    .zmark, .zwordmark { display: block; flex-shrink: 0; }
    .nav { display: flex; align-items: center; gap: 2px; font-size: 13.5px; }
    .nav-link { color: var(--muted); padding: 6px 10px; border-radius: 6px; transition: color 0.12s; }
    .nav-link:hover { color: var(--ink); }
    .nav-link[aria-current="page"] { color: var(--ink); font-weight: 500; }
    .nav-sep { width: 1px; height: 16px; background: var(--line); margin: 0 10px; }
    .user-chip { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); margin-right: 6px; }
    .avatar { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 50%; background: var(--chip); color: var(--ink); border: 1px solid var(--line); font-size: 10px; font-weight: 600; letter-spacing: 0.02em; flex-shrink: 0; }
    .avatar-lg { width: 30px; height: 30px; font-size: 11px; }

    /* Type */
    .t-display { font-size: 40px; line-height: 1.1; letter-spacing: -0.035em; font-weight: 600; color: var(--ink); max-width: 15em; text-wrap: balance; }
    .t-title { font-size: 24px; line-height: 32px; letter-spacing: -0.025em; font-weight: 600; color: var(--ink); }
    .t-h2 { font-size: 16px; line-height: 24px; letter-spacing: -0.011em; font-weight: 600; color: var(--ink); }
    .t-h3 { font-size: 14px; line-height: 20px; font-weight: 500; color: var(--ink); }
    .t-lede { font-size: 16px; line-height: 26px; color: var(--muted); max-width: 37em; }
    .t-body { font-size: 14px; line-height: 22px; color: var(--muted); max-width: 64ch; }
    .t-compact { font-size: 13px; line-height: 20px; color: var(--muted); }
    .t-meta { font-size: 13px; line-height: 20px; color: var(--dim); }

    /* Buttons */
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-family: var(--sans); font-size: 13.5px; font-weight: 500; line-height: 1; height: 34px; padding: 0 12px; border-radius: 7px; border: 1px solid transparent; cursor: pointer; white-space: nowrap; text-decoration: none; transition: background 0.12s, border-color 0.12s, color 0.12s; }
    .btn-primary { background: var(--ink); color: #FFFFFF; border-color: var(--ink); }
    .btn-primary:hover { background: #2B2B2B; border-color: #2B2B2B; }
    .btn-secondary { background: var(--surface); color: var(--ink); border-color: var(--line-ctrl); box-shadow: var(--shadow); }
    .btn-secondary:hover { background: var(--hover); border-color: var(--line-strong); }
    .btn-ghost { background: transparent; color: var(--muted); }
    .btn-ghost:hover { background: var(--chip); color: var(--ink); }
    .btn-danger { background: var(--surface); color: var(--err-ink); border-color: var(--line-ctrl); }
    .btn-danger:hover { background: #FEF3F2; border-color: #FECDCA; }
    .btn-ghost-danger { background: transparent; color: var(--err-ink); }
    .btn-ghost-danger:hover { background: #FEF3F2; }
    .btn-sm { height: 30px; padding: 0 10px; font-size: 13px; border-radius: 6px; }
    .btn-xs { height: 28px; padding: 0 10px; font-size: 12.5px; border-radius: 6px; }
    .btn-lg { height: 38px; padding: 0 16px; font-size: 14px; border-radius: 8px; }
    .btn-block { width: 100%; }

    /* Forms */
    .field { margin-bottom: 14px; }
    .field label, .label { display: block; font-size: 13px; font-weight: 500; color: var(--ink); margin-bottom: 6px; }
    .field-hint { font-size: 12.5px; line-height: 18px; color: var(--dim); margin-top: 6px; }
    input[type=text], input[type=email], input[type=password], select, textarea {
      width: 100%; background: var(--surface); color: var(--ink);
      border: 1px solid var(--line-ctrl); border-radius: 7px;
      height: 36px; padding: 0 11px; font-size: 14px; font-family: var(--sans);
      transition: border-color 0.12s, box-shadow 0.12s;
    }
    input::placeholder, textarea::placeholder { color: var(--faint); }
    input:hover, select:hover, textarea:hover { border-color: var(--line-strong); }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--gold); box-shadow: 0 0 0 3px var(--gold-soft); }
    input[readonly] { background: var(--sunken); }
    textarea { height: auto; padding: 10px 12px; font-family: var(--mono); font-size: 12.5px; line-height: 1.6; resize: vertical; }
    select { width: auto; padding-right: 30px; appearance: none; -webkit-appearance: none; cursor: pointer; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 6l4 4 4-4' fill='none' stroke='%23666666' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 9px center; background-size: 14px; }
    .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .field-row .field { margin-bottom: 0; }
    .pw-wrap { position: relative; }
    .pw-wrap input { padding-right: 64px; }
    .pw-toggle { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); height: 28px; padding: 0 10px; font-size: 12.5px; font-weight: 500; color: var(--muted); background: transparent; border: 0; border-radius: 5px; cursor: pointer; font-family: var(--sans); }
    .pw-toggle:hover { background: var(--chip); color: var(--ink); }
    .copy-field { display: flex; align-items: center; gap: 4px; height: 36px; padding: 3px; background: var(--surface); border: 1px solid var(--line-ctrl); border-radius: 8px; transition: border-color 0.12s, box-shadow 0.12s; }
    .copy-field:focus-within { border-color: var(--gold); box-shadow: 0 0 0 3px var(--gold-soft); }
    .copy-field input { flex: 1; min-width: 0; height: 28px; border: 0; background: transparent; padding: 0 8px; font-family: var(--mono); font-size: 12.5px; color: var(--ink); }
    .copy-field input:hover { border: 0; }
    .copy-field input:focus { box-shadow: none; }
    .copy-field .btn { flex-shrink: 0; }

    /* Notices */
    .notice { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border-radius: 8px; font-size: 13px; line-height: 20px; border: 1px solid var(--line-ctrl); background: var(--surface); color: var(--ink); margin-bottom: 16px; }
    .notice svg { margin-top: 3px; color: var(--dim); }
    .notice-ok svg { color: var(--ok); }
    .notice-err { border-color: #FECDCA; background: #FFFBFA; color: var(--err-ink); }
    .notice-gold svg { color: var(--gold); }

    /* Status */
    .status { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--muted); white-space: nowrap; }
    .dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; flex-shrink: 0; background: var(--line-strong); }
    .dot-ok { background: var(--ok); }
    .dot-shared { background: var(--gold); }
    .dot-miss { background: #C7C7CC; }
    .dot-err { background: var(--err); }
    .status-err { color: var(--err-ink); }
    .tag { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 5px; font-size: 12px; font-weight: 500; background: var(--chip); color: var(--muted); white-space: nowrap; }

    /* Tiles */
    .tile { display: inline-flex; align-items: center; justify-content: center; border: 1px solid rgba(0, 0, 0, 0.07); flex-shrink: 0; }
    .tile-letter { font-weight: 600; color: var(--muted); }
    .tile-pair { display: inline-flex; }
    .tile-pair .tile + .tile { margin-left: -4px; box-shadow: 0 0 0 2px var(--surface); }

    /* Panels and tables */
    .panel { background: var(--surface); border: 1px solid var(--line-ctrl); border-radius: 10px; overflow: hidden; min-width: 0; max-width: 100%; }
    .table-wrap { position: relative; overflow-x: auto; -webkit-overflow-scrolling: touch; min-width: 0; max-width: 100%; }
    table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
    th, td { text-align: left; padding: 10px 16px; height: 44px; line-height: 20px; border-bottom: 1px solid var(--line-row); vertical-align: middle; }
    th { height: 36px; padding-top: 8px; padding-bottom: 8px; font-size: 12px; font-weight: 500; color: var(--dim); white-space: nowrap; border-bottom-color: var(--line); }
    td { color: var(--muted); }
    tbody tr:last-child td { border-bottom: 0; }
    td.right, th.right { text-align: right; }
    td code { white-space: nowrap; word-break: normal; }
    .cell-svc { display: flex; align-items: center; gap: 10px; font-weight: 500; color: var(--ink); white-space: nowrap; }
    .cell-private { display: inline-flex; align-items: center; gap: 6px; color: var(--dim); }
    .cell-person { display: flex; align-items: center; gap: 10px; }
    .cell-person .name { font-weight: 500; color: var(--ink); line-height: 18px; }
    .cell-person .mono { color: var(--dim); font-size: 12px; }
    .cell-actions { display: inline-flex; gap: 2px; justify-content: flex-end; align-items: center; }
    .cell-actions form { margin: 0; }

    /* Underline tabs */
    .tabs { display: flex; gap: 24px; border-bottom: 1px solid var(--line); margin-top: 20px; overflow-x: auto; }
    .tabs-rule { border-bottom: 1px solid var(--line); margin-top: 20px; }
    .tab { display: inline-flex; align-items: center; gap: 6px; padding: 10px 0; font-size: 13.5px; color: var(--muted); border-bottom: 2px solid transparent; margin-bottom: -1px; white-space: nowrap; }
    .tab:hover { color: var(--ink); }
    .tab[aria-current="page"] { color: var(--ink); font-weight: 500; border-bottom-color: var(--ink); }
    .tab-count { font-size: 12px; color: var(--dim); font-weight: 400; font-variant-numeric: tabular-nums; }

    /* Segmented control (CSS only) */
    .radio-hidden { position: absolute; opacity: 0; width: 1px; height: 1px; pointer-events: none; }
    .seg { display: inline-flex; gap: 2px; padding: 2px; background: var(--chip); border-radius: 8px; }
    .seg label { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; font-size: 13px; font-weight: 500; color: var(--muted); border-radius: 6px; cursor: pointer; user-select: none; white-space: nowrap; transition: color 0.12s, background 0.12s; }
    .seg label:hover { color: var(--ink); }
    .seg-hint { color: var(--dim); font-weight: 400; }
    .seg-sm label { height: 24px; padding: 0 10px; font-size: 12.5px; border-radius: 5px; }
    .pane { display: none; }
    #trackChat:checked ~ .setup-head label[for="trackChat"],
    #trackCode:checked ~ .setup-head label[for="trackCode"],
    #osBash:checked ~ .os-head label[for="osBash"],
    #osPwsh:checked ~ .os-head label[for="osPwsh"] { background: var(--surface); color: var(--ink); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.06); }
    #trackChat:focus-visible ~ .setup-head label[for="trackChat"],
    #trackCode:focus-visible ~ .setup-head label[for="trackCode"],
    #osBash:focus-visible ~ .os-head label[for="osBash"],
    #osPwsh:focus-visible ~ .os-head label[for="osPwsh"] { outline: 2px solid var(--gold); outline-offset: 1px; }
    #trackChat:checked ~ .pane-chat, #trackCode:checked ~ .pane-code,
    #osBash:checked ~ .pane-bash, #osPwsh:checked ~ .pane-pwsh { display: block; }

    /* Setup hero */
    .hero { padding: 72px 0 0; }
    .hero .t-lede { margin-top: 16px; }
    .hero-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 28px; }
    .metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin-top: 48px; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
    .metric { padding: 16px 20px; }
    .metric:first-child { padding-left: 0; }
    .metric + .metric { border-left: 1px solid var(--line); }
    .metric-val { font-size: 20px; line-height: 28px; font-weight: 600; letter-spacing: -0.02em; color: var(--ink); font-variant-numeric: tabular-nums; }
    .metric-label { font-size: 13px; line-height: 20px; color: var(--dim); }

    /* Sections */
    .section { padding-top: 64px; }
    .sec-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 16px; }
    .sec-head > div { display: flex; flex-direction: column; gap: 4px; }

    /* Setup panel */
    .setup { position: relative; }
    .setup-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 10px 12px 10px 10px; border-bottom: 1px solid var(--line-row); }
    .setup-head .t-meta { display: inline-flex; align-items: center; gap: 6px; padding-right: 4px; }
    .pane-body { padding: 24px; display: flex; flex-direction: column; gap: 24px; }
    .field-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }
    .field-head .label { margin: 0; }
    .works { display: inline-flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--dim); }
    .steps3 { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; }
    .steps3 li { display: flex; flex-direction: column; gap: 4px; }
    .step-n { font-family: var(--mono); font-size: 12px; color: var(--dim); font-variant-numeric: tabular-nums; }
    .step-t { font-size: 14px; font-weight: 500; color: var(--ink); }
    .step-d { font-size: 13px; line-height: 20px; color: var(--muted); }
    .try { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding-top: 20px; border-top: 1px solid var(--line-row); }
    .try-label { font-size: 13px; color: var(--dim); }
    .chip { display: inline-flex; align-items: center; gap: 8px; height: 30px; padding: 0 12px; border-radius: 999px; border: 1px solid var(--line-ctrl); background: var(--surface); font-family: var(--sans); font-size: 13px; color: var(--ink); cursor: pointer; transition: background 0.12s, border-color 0.12s; }
    .chip:hover { background: var(--hover); border-color: var(--line-strong); }
    .chip svg { color: var(--dim); }
    .code { border: 1px solid var(--line-ctrl); border-radius: 8px; overflow: hidden; background: var(--sunken); }
    .code-head { display: flex; align-items: center; gap: 4px; height: 40px; padding: 0 6px 0 12px; background: var(--surface); border-bottom: 1px solid var(--line-row); }
    .code-title { display: inline-flex; align-items: center; gap: 7px; margin-right: auto; font-size: 12.5px; font-weight: 500; color: var(--muted); }
    .code-title svg { color: var(--dim); }
    .code textarea { display: block; border: 0; border-radius: 0; background: var(--sunken); height: 106px; min-height: 106px; padding: 12px 14px; font-size: 12.5px; line-height: 20px; color: #333333; }
    .code textarea:focus { box-shadow: inset 0 0 0 1px var(--gold); }
    .os { position: relative; display: flex; flex-direction: column; gap: 10px; }
    .os-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .cmd-list { border: 1px solid var(--line-ctrl); border-radius: 8px; background: var(--surface); }
    .cmd { display: flex; align-items: center; gap: 8px; padding: 0 0 0 12px; }
    .cmd + .cmd { border-top: 1px solid var(--line-row); }
    .cmd-label { width: 52px; flex-shrink: 0; font-size: 12.5px; color: var(--dim); }
    .cmd .copy-field { flex: 1; min-width: 0; border: 0; border-radius: 0 8px 8px 0; height: 40px; padding: 6px; background: transparent; }
    .cmd .copy-field:focus-within { box-shadow: none; }
    .cmd .copy-field input { color: #333333; }

    /* Benchmarks */
    .legend { display: flex; gap: 16px; align-items: center; white-space: nowrap; font-size: 12.5px; color: var(--dim); }
    .swatch { width: 8px; height: 8px; display: inline-block; margin-right: 6px; border-radius: 2px; }
    .swatch-z { background: var(--ink); }
    .swatch-g { background: var(--line-strong); }
    .bench td { height: 60px; }
    .bench-name { color: var(--ink); font-weight: 500; line-height: 20px; }
    .bench-hint { font-size: 12.5px; color: var(--dim); line-height: 18px; }
    .val-old { font-family: var(--mono); font-size: 12.5px; color: var(--dim); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .val-new { font-family: var(--mono); font-size: 12.5px; color: var(--ink); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .bars { display: flex; flex-direction: column; gap: 4px; width: 140px; }
    .bar { height: 6px; border-radius: 3px; background: var(--line-row); overflow: hidden; }
    .bar > span { display: block; height: 100%; min-width: 3px; border-radius: 3px; }
    .bar-old > span { background: var(--line-strong); }
    .bar-new > span { background: var(--ink); }
    .gain { color: var(--ink); font-weight: 500; white-space: nowrap; }

    details.disclose > summary { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13px; font-weight: 500; color: var(--muted); user-select: none; list-style: none; }
    details.disclose > summary::-webkit-details-marker { display: none; }
    details.disclose > summary:hover { color: var(--ink); }
    details.disclose[open] > summary .chev { transform: rotate(180deg); }
    .chev { transition: transform 0.15s; }
    code { font-family: var(--mono); font-size: 12px; background: var(--chip); padding: 1px 5px; border-radius: 4px; color: var(--ink); word-break: break-all; }
    kbd { font-family: var(--mono); font-size: 11.5px; background: var(--surface); border: 1px solid var(--line-ctrl); border-bottom-width: 2px; padding: 0 5px; border-radius: 4px; color: var(--ink); }

    /* Connections header */
    .page-head { padding-top: 40px; }
    .ph-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .ph-sub { margin-top: 4px; font-size: 14px; line-height: 22px; color: var(--muted); }
    .url-chip { display: inline-flex; align-items: center; height: 28px; padding: 0 2px 0 10px; gap: 6px; max-width: 100%; background: var(--surface); border: 1px solid var(--line-ctrl); border-radius: 7px; }
    .url-chip input { flex: 0 1 auto; min-width: 0; height: 24px; padding: 0; border: 0; background: transparent; font-family: var(--mono); font-size: 12px; color: var(--muted); }
    .url-chip input:hover { border: 0; }
    .url-chip input:focus { box-shadow: none; color: var(--ink); }
    .icon-btn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 24px; min-width: 24px; padding: 0 5px; border: 0; border-radius: 5px; background: transparent; color: var(--dim); font-family: var(--sans); font-size: 12px; font-weight: 500; cursor: pointer; }
    .icon-btn:hover { background: var(--chip); color: var(--ink); }

    /* Grouped lists */
    .group { margin-top: 32px; }
    .group-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
    .group-title { font-size: 14px; line-height: 20px; font-weight: 600; color: var(--ink); display: inline-flex; align-items: baseline; gap: 8px; }
    .group-count { color: var(--dim); font-weight: 400; font-variant-numeric: tabular-nums; }
    .group-hint { font-size: 13px; color: var(--dim); }
    .svc { position: relative; scroll-margin-top: 72px; }
    .svc + .svc { border-top: 1px solid var(--line-row); }
    .svc-row { display: flex; align-items: center; gap: 12px; min-height: 68px; padding: 12px 16px; }
    .svc-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .svc-line { display: flex; align-items: center; gap: 10px; min-width: 0; flex-wrap: wrap; row-gap: 2px; }
    .svc-name { font-size: 14px; line-height: 20px; font-weight: 500; color: var(--ink); white-space: nowrap; margin: 0; }
    .svc-sub { font-size: 13px; line-height: 20px; color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .svc-sub .sep { margin: 0 7px; color: #C7C7CC; }
    .svc-sub .mono { font-size: 12px; }
    .svc-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
    .svc-actions form { margin: 0; }
    .shelf-toggle { position: absolute; opacity: 0; width: 1px; height: 1px; pointer-events: none; }
    .shelf-btn .chev { color: var(--dim); margin-right: -2px; }
    .shelf-toggle:checked ~ .svc-row .shelf-btn { background: var(--hover); border-color: var(--line-strong); }
    .shelf-toggle:checked ~ .svc-row .shelf-btn .chev { transform: rotate(180deg); }
    .shelf-toggle:focus-visible ~ .svc-row .shelf-btn { outline: 2px solid var(--gold); outline-offset: 2px; }
    .shelf { display: none; padding: 20px 16px 20px 60px; background: var(--sunken); border-top: 1px solid var(--line-row); }
    .shelf-toggle:checked ~ .shelf { display: block; }
    .svc:last-child .shelf { border-radius: 0 0 10px 10px; }
    .shelf > * + * { margin-top: 16px; }
    .shelf-desc { font-size: 13px; line-height: 20px; color: var(--muted); max-width: 64ch; }
    .shelf form, .shelf .otp, .shelf .disclose { max-width: 600px; }
    .shelf-split { border-top: 1px solid var(--line); padding-top: 16px; }
    .shelf-split > * + * { margin-top: 12px; }
    .shelf-danger { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; border-top: 1px solid var(--line); padding-top: 16px; }
    .panel-form { display: flex; align-items: center; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--line-row); flex-wrap: wrap; }
    .panel-form input { flex: 1; min-width: 200px; height: 32px; font-size: 13.5px; }
    .panel-form select { height: 32px; font-size: 13.5px; }
    .panel-form .btn { height: 32px; }
    .panel-form-icon { display: inline-flex; color: var(--dim); margin-right: 2px; }
    .panel-empty { padding: 14px 16px; font-size: 13px; color: var(--dim); }

    /* Bookmarklet */
    .bm { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); background: var(--surface); border: 1px solid var(--line-ctrl); border-radius: 8px; }
    .bm-step { padding: 14px; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
    .bm-step + .bm-step { border-left: 1px solid var(--line-row); }
    .bm-title { display: flex; align-items: baseline; gap: 8px; font-size: 13px; font-weight: 500; color: var(--ink); }
    .drag-pill { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px 0 6px; border-radius: 6px; background: var(--surface); border: 1px solid var(--line-strong); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05); font-size: 13px; font-weight: 500; color: var(--ink); cursor: grab; }
    .drag-pill:hover { border-color: var(--gold); }
    .drag-pill:active { cursor: grabbing; }
    .drag-grip { display: inline-flex; color: var(--dim); }
    .countdown { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--dim); font-variant-numeric: tabular-nums; }

    /* OTP */
    .otp { background: var(--surface); border: 1px solid var(--line-ctrl); border-radius: 8px; padding: 16px; display: flex; flex-direction: column; gap: 12px; }
    .otp-input { font-family: var(--mono) !important; font-size: 18px !important; letter-spacing: 0.4em; text-align: center; height: 38px !important; max-width: 200px; }

    /* Reveal */
    .reveal { margin-top: 20px; padding: 16px; background: var(--surface); border: 1px solid var(--line-ctrl); border-radius: 10px; display: flex; flex-direction: column; gap: 10px; }
    .reveal-head { display: flex; align-items: center; gap: 10px; font-size: 13.5px; }
    .reveal-head svg { color: var(--gold); }

    /* Consent choices */
    .choice-list { border: 1px solid var(--line-ctrl); border-radius: 8px; overflow: hidden; }
    .choice { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; background: var(--surface); cursor: pointer; transition: background 0.12s; }
    .choice + .choice { border-top: 1px solid var(--line-row); }
    .choice:hover { background: var(--hover); }
    .choice:has(input:checked) { background: var(--sunken); }
    .choice input { accent-color: #111111; margin: 2px 0 0; width: 16px; height: 16px; flex-shrink: 0; }
    .choice-title { font-size: 14px; line-height: 20px; font-weight: 500; color: var(--ink); }
    .choice-hint { font-size: 12.5px; font-weight: 400; color: var(--dim); margin-left: 6px; }
    .scope-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 6px; margin-top: 10px; }
    .scope-opt { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); font-size: 12px; font-family: var(--mono); color: var(--ink); cursor: pointer; }
    .scope-opt input { accent-color: #111111; }
    .scope-opt:has(input:checked) { border-color: var(--line-strong); }
    .subcard { background: var(--sunken); border: 1px solid var(--line); border-radius: 8px; padding: 12px; }

    /* Auth */
    body.auth { min-height: 100vh; display: flex; flex-direction: column; }
    .auth-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 20px 24px; font-size: 13px; }
    .auth-top a { color: var(--muted); display: inline-flex; align-items: center; gap: 6px; }
    .auth-top a:hover { color: var(--ink); }
    .auth-main { flex: 1; width: 100%; max-width: 380px; margin: 0 auto; padding: 6vh 20px 48px; display: flex; flex-direction: column; }
    .auth-main-wide { max-width: 460px; }
    .auth-emblem { display: flex; justify-content: center; margin-bottom: 24px; }
    .auth-title { font-size: 22px; line-height: 30px; letter-spacing: -0.025em; font-weight: 600; color: var(--ink); text-align: center; }
    .auth-sub { font-size: 14px; line-height: 21px; color: var(--muted); text-align: center; margin-top: 6px; }
    .auth-sub .mono { font-size: 13px; color: var(--ink); }
    .auth-card { margin-top: 24px; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow); padding: 24px; }
    .auth-alt { text-align: center; font-size: 13px; color: var(--muted); margin-top: 20px; }
    .auth-alt a { color: var(--ink); font-weight: 500; }
    .auth-alt a:hover { text-decoration: underline; text-underline-offset: 3px; }
    .auth-note { text-align: center; font-size: 13px; color: var(--dim); margin-top: 6px; }
    .auth-foot { text-align: center; padding: 24px; font-size: 12px; color: var(--dim); }
    .state-icon { width: 44px; height: 44px; margin: 0 auto 20px; border-radius: 10px; display: flex; align-items: center; justify-content: center; background: var(--surface); border: 1px solid var(--line-ctrl); color: var(--muted); }
    .bridge { display: flex; align-items: center; justify-content: center; margin-bottom: 24px; }
    .bridge-line { position: relative; width: 64px; height: 1px; margin: 0 6px; background: var(--line-strong); }
    .bridge-check { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 20px; height: 20px; border-radius: 50%; background: var(--surface); color: var(--ok); border: 1px solid var(--line-ctrl); display: inline-flex; align-items: center; justify-content: center; }
    .bridge-check svg { width: 11px; height: 11px; }
    .user-badge { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--sunken); }
    .user-badge .email { font-size: 13.5px; font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }

    .footer { margin-top: 80px; padding: 24px 0 40px; border-top: 1px solid var(--line); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; font-size: 12.5px; color: var(--dim); }
    .footer .brand { font-size: 12.5px; }

    @media (max-width: 760px) {
      html, body { overflow-x: clip; max-width: 100%; }
      .shell, main, section { min-width: 0; max-width: 100%; }
      .t-display { font-size: 32px; }
      .hero { padding-top: 48px; }
      .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .metric:nth-child(3) { padding-left: 0; border-left: 0; border-top: 1px solid var(--line); }
      .metric:nth-child(4) { border-top: 1px solid var(--line); }
      .steps3, .bm, .field-row { grid-template-columns: 1fr; }
      .bm-step + .bm-step { border-left: 0; border-top: 1px solid var(--line-row); }
      .seg-hint, .user-chip, .nav-sep, .hide-sm { display: none; }
      .topbar-inner, .shell { padding: 0 16px; }
      .url-chip { width: 100%; }
      .url-chip input { flex: 1 1 auto; width: auto !important; }
      .panel-bar { flex-wrap: wrap; }
      .panel-bar input, .panel-bar select { width: 100%; min-width: 0; }
      .table-wrap { max-width: 100%; overflow-x: auto; }
      .group-head { flex-direction: column; gap: 2px; }
      .legend { white-space: normal; flex-wrap: wrap; }
      .svc-row { flex-wrap: wrap; }
      .svc-actions { width: 100%; padding-left: 44px; }
      .svc-sub { white-space: normal; }
      .shelf { padding-left: 16px; }
      .pane-body { padding: 20px 16px; }
    }
    @media (max-width: 520px) {
      .nav-link-opt, .brand-sub, .topbar .brand-divider { display: none; }
      .nav { font-size: 13px; }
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
    ? `${zenithWordmark(20)}<span class="brand-divider" aria-hidden="true"></span><span class="brand-sub">Cloud MCP</span>`
    : `${zenithMark(24)}<span>${esc(brand)} <span class="brand-sub">Cloud MCP</span></span>`;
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
               <form method="POST" action="/logout" style="margin:0"><button class="btn btn-ghost btn-sm" type="submit" title="Signed in as ${esc(user.email)}">Sign out</button></form>`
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
    ? `${zenithWordmark(14)}<span class="brand-divider" style="height:12px" aria-hidden="true"></span><span class="brand-sub">Cloud MCP</span>`
    : `${zenithMark(18)}<span>${esc(brand)} <span class="brand-sub">Cloud MCP</span></span>`;
  return `<footer class="footer">
    <span class="brand">${lockup}</span>
    <span>All times shown in Philippine time (Asia/Manila, GMT+8)</span>
  </footer>`;
}

function authLayout(opts: { brand: string; title: string; sub?: string; card: string; after?: string; topRight?: string; wide?: boolean; emblem?: string }): string {
  const isZenith = opts.brand.toLowerCase() === "zenith";
  const defaultEmblem = isZenith
    ? `<a class="auth-emblem" href="/setup" aria-label="${esc(opts.brand)} Cloud MCP home">${zenithWordmark(26)}</a>`
    : `<a class="auth-emblem" href="/setup" aria-label="${esc(opts.brand)} Cloud MCP home">${zenithMark(40)}</a>`;
  return `<header class="auth-top">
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
  <footer class="auth-foot">All times shown in Philippine time (Asia/Manila, GMT+8)</footer>`;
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
        ${opts.info ? `<div class="notice notice-ok" role="status">${ICONS.check}<span>${esc(opts.info)}</span></div>` : ""}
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
        <p class="auth-note">Forgot your password? Ask a Zenith admin on Pumble for a 1-time reset link.</p>`,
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
      card: `${invitedMode ? `<div class="notice notice-ok">${ICONS.check}<span><strong>Invite verified.</strong> Your email is locked to this invite.</span></div>` : ""}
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
                  <input id="inviteCode" name="inviteCode" type="text" placeholder="Paste your invite code">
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
        card: `<div class="stack-3">
            <p class="t-compact" style="text-align:center">Ask ${esc(opts.adminContact || "a Zenith admin")} on Pumble for a fresh link, then open it within 30 minutes.</p>
            <a class="btn btn-primary btn-lg btn-block" href="/login">Back to sign in</a>
            <a class="btn btn-ghost btn-block" href="/setup">Open setup guide</a>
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
      sub: `Resetting <span class="mono">${esc(opts.email)}</span>`,
      card: `${expPh ? `<div class="notice">${ICONS.clock}<span>Link valid until ${esc(expPh)}.</span></div>` : ""}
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
  const clientTile = iconTile(clientIcon, 44, opts.clientName);
  const resp = pageShell(
    `Authorize ${opts.clientName} | ${opts.brand} Cloud MCP`,
    authLayout({
      brand: opts.brand,
      wide: true,
      emblem: `<div class="bridge" aria-hidden="true">${clientTile}<span class="bridge-line"><span class="bridge-check">${ICONS.check}</span></span>${zenithMark(44)}</div>`,
      title: `Authorize ${esc(opts.clientName)}`,
      sub: `${esc(opts.clientName)} wants to connect to ${esc(opts.brand)} Cloud MCP.`,
      card: `<div class="user-badge">
          <span class="avatar avatar-lg" aria-hidden="true">${esc(initials(opts.user.name || opts.user.email))}</span>
          <div style="min-width:0;flex:1">
            <p class="t-meta" style="font-size:12px;line-height:16px">Signed in as</p>
            <p class="email">${esc(opts.user.email)}</p>
          </div>
          <span class="status"><span class="dot dot-ok"></span>Verified</span>
        </div>
        <form method="POST" action="/authorize/decision" class="stack-4" style="margin-top:20px">
          <input type="hidden" name="handle" value="${esc(opts.handle)}">
          <p class="label" style="margin:0">Choose access</p>
          <div class="choice-list">
            <label class="choice">
              <input type="radio" name="accessMode" value="full" checked>
              <div class="stack-1" style="flex:1">
                <p class="choice-title">Full access<span class="choice-hint">Recommended</span></p>
                <p class="t-compact">Read all 9 synced Zenith sources and take actions using only the personal logins you connect on Connections.</p>
              </div>
            </label>
            <label class="choice">
              <input type="radio" name="accessMode" value="readonly">
              <div class="stack-1" style="flex:1">
                <p class="choice-title">Read only</p>
                <p class="t-compact">Let ${esc(opts.clientName)} read briefs, search Pumble, Monday, CMS, WordPress, Checkout, and Klaviyo, with all write tools blocked.</p>
              </div>
            </label>
          </div>
          <details class="disclose">
            <summary>Customize individual scopes ${ICONS.chevron}</summary>
            <div class="subcard" style="margin-top:10px">
              <p class="t-meta">Select Custom to pick exact scopes. Leaving all unchecked defaults safely to read only.</p>
              <label class="scope-opt" style="margin-top:10px;max-width:260px;font-family:var(--sans);font-size:13px"><input type="radio" name="accessMode" value="custom"><span>Use custom scopes below</span></label>
              <div class="scope-grid">${customCheckboxes}</div>
            </div>
          </details>
          <div class="row" style="flex-wrap:nowrap;gap:8px;padding-top:4px">
            <button class="btn btn-secondary btn-lg" type="submit" name="decision" value="deny" style="flex:1">Deny</button>
            <button class="btn btn-primary btn-lg" type="submit" name="decision" value="approve" style="flex:2">Approve connection</button>
          </div>
          <p class="t-meta row" style="gap:6px;justify-content:center;font-size:12.5px">${ICONS.lock}<span>Redirects to <span class="mono">${esc(opts.redirectHost)}</span> after you decide</span></p>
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
  const firstPrompt = "Give me today's Zenith brief in Philippine time.";

  const sysRow = (icon: IconId, name: string, shared: string, personal: string, sharedIsPrivate = false) =>
    `<tr>
      <td><span class="cell-svc">${iconTile(icon, 22)}${name}</span></td>
      <td>${sharedIsPrivate ? `<span class="cell-private">${ICONS.lock}${shared}</span>` : `<span class="ink">${shared}</span>`}</td>
      <td>${personal}</td>
    </tr>`;

  const benchRow = (o: { title: string; hint: string; old: string; oldPct: string; cloud: string; cloudPct: string; gain: string }) =>
    `<tr>
      <td><p class="bench-name">${o.title}</p><p class="bench-hint">${o.hint}</p></td>
      <td class="right"><span class="val-old">${o.old}</span></td>
      <td class="right"><span class="val-new">${o.cloud}</span></td>
      <td class="hide-sm"><div class="bars" aria-hidden="true"><div class="bar bar-old"><span style="width:${o.oldPct}"></span></div><div class="bar bar-new"><span style="width:${o.cloudPct}"></span></div></div></td>
      <td class="right"><span class="gain">${o.gain}</span></td>
    </tr>`;

  return pageShell(
    `Setup | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "setup", opts.user)}
    <main id="main" class="shell">
      <section class="hero">
        <h1 class="t-display">Your AI already knows what is happening in ${esc(opts.brand)}.</h1>
        <p class="t-lede">Pumble, Monday, Zenith CMS, WordPress, Checkout, Klaviyo, Amare Work, Gmail, and Drive stay synced in the background, ready for ChatGPT, Claude, or your coding agent.</p>
        <div class="hero-actions">
          ${
            opts.user
              ? `<a class="btn btn-primary btn-lg" href="/connections">Open connections</a>`
              : `<a class="btn btn-primary btn-lg" href="/login">Sign in to connect</a>`
          }
          <button class="btn btn-secondary btn-lg" type="button" data-copy-text="${esc(opts.mcpUrl)}">${ICONS.copy}<span>Copy MCP URL</span></button>
        </div>
        <div class="metrics">
          <div class="metric"><p class="metric-val">${BENCH.briefWarmMs}</p><p class="metric-label">Warm brief read</p></div>
          <div class="metric"><p class="metric-val">${BENCH.tokensPerBrief}</p><p class="metric-label">Tokens per catch-up</p></div>
          <div class="metric"><p class="metric-val">9</p><p class="metric-label">Live sources</p></div>
          <div class="metric"><p class="metric-val">0</p><p class="metric-label">AI tokens spent on sync</p></div>
        </div>
      </section>

      <section class="section" id="connect">
        <div class="sec-head">
          <div>
            <h2 class="t-h2">Connect your AI</h2>
            <p class="t-body">Shared company reads work the moment you connect. No repo clone, no Bitwarden, no owner permissions on Monday or Pumble.</p>
          </div>
        </div>
        <div class="panel setup">
          <input class="radio-hidden" type="radio" name="track" id="trackChat" checked>
          <input class="radio-hidden" type="radio" name="track" id="trackCode">
          <div class="setup-head">
            <div class="seg" role="presentation">
              <label for="trackChat">ChatGPT &amp; Claude</label>
              <label for="trackCode">Coding agents <span class="seg-hint">Codex, Claude Code, Cursor, T3 Code</span></label>
            </div>
            <span class="t-meta">${ICONS.clock}About 2 minutes</span>
          </div>

          <div class="pane pane-chat">
            <div class="pane-body">
              <div>
                <div class="field-head">
                  <label class="label" for="mcpUrlInput">MCP server URL</label>
                  <span class="works"><span class="tile-pair">${iconTile("chatgpt", 18)}${iconTile("claude", 18)}</span>ChatGPT, Claude web, Claude Desktop</span>
                </div>
                ${copyField("mcpUrlInput", opts.mcpUrl, "Copy URL", { primary: true, ariaLabel: "Zenith Cloud MCP URL" })}
              </div>
              <ol class="steps3">
                <li><span class="step-n">01</span><p class="step-t">Open connector settings</p><p class="step-d">In Claude or ChatGPT, go to <span class="ink">Settings &rsaquo; Connectors &rsaquo; Add custom connector</span>.</p></li>
                <li><span class="step-n">02</span><p class="step-t">Paste the URL</p><p class="step-d">Paste the URL above and save. It uses standard OAuth 2.1.</p></li>
                <li><span class="step-n">03</span><p class="step-t">Sign in and approve</p><p class="step-d">Use your @amaregroup.ph account, then click Approve.</p></li>
              </ol>
              <div class="try">
                <span class="try-label">Then try asking</span>
                <button class="chip" type="button" data-copy-text="${esc(firstPrompt)}" title="Copy prompt"><span>${esc(firstPrompt)}</span>${ICONS.copy}</button>
              </div>
            </div>
          </div>

          <div class="pane pane-code">
            <div class="pane-body">
              <p class="t-body">Paste this prompt into your agent. It checks for old local MCPs, configures each installed client, and verifies the connection live.</p>
              <div class="code">
                <div class="code-head">
                  <span class="code-title">${ICONS.terminal}Setup prompt</span>
                  <a class="btn btn-ghost btn-xs" href="/connections">Mint personal token</a>
                  <button class="btn btn-secondary btn-xs" type="button" data-copy-target="agentPromptBox">${ICONS.copy}<span>Copy prompt</span></button>
                </div>
                <textarea id="agentPromptBox" readonly rows="4" spellcheck="false" aria-label="Agent setup prompt">${esc(agentPrompt)}</textarea>
              </div>
              <div class="os">
                <input class="radio-hidden" type="radio" name="osTab" id="osBash" checked>
                <input class="radio-hidden" type="radio" name="osTab" id="osPwsh">
                <div class="os-head">
                  <p class="t-h3">Or run the installer</p>
                  <div class="seg seg-sm" role="presentation">
                    <label for="osBash" title="macOS, Linux, Git Bash">Bash</label>
                    <label for="osPwsh" title="Windows PowerShell">PowerShell</label>
                  </div>
                </div>
                <div class="pane pane-bash">
                  <div class="cmd-list">
                    <div class="cmd"><span class="cmd-label">Scan</span>${copyField("cmdDetect", detectCmdBash, "Copy", { ariaLabel: "Read-only scan command" })}</div>
                    <div class="cmd"><span class="cmd-label">Install</span>${copyField("cmdInstallBash", installCmdBash, "Copy", { ariaLabel: "Install and verify command" })}</div>
                  </div>
                </div>
                <div class="pane pane-pwsh">
                  <div class="cmd-list">
                    <div class="cmd"><span class="cmd-label">Scan</span>${copyField("cmdDetectPwsh", detectCmdPwsh, "Copy", { ariaLabel: "Read-only scan command" })}</div>
                    <div class="cmd"><span class="cmd-label">Install</span>${copyField("cmdInstallPwsh", installCmdPwsh, "Copy", { ariaLabel: "Install and verify command" })}</div>
                  </div>
                </div>
                <p class="t-meta">Scan is read only. Install needs a personal token from Connections.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="sec-head">
          <div>
            <h2 class="t-h2">What works on day one</h2>
            <p class="t-body">Every teammate reads shared company systems automatically. Connect a personal login only for private DMs, inbox, or edits under your own name.</p>
          </div>
          <a class="btn btn-secondary btn-sm" href="/connections">Open connections</a>
        </div>
        <div class="panel table-wrap">
          <table>
            <thead>
              <tr>
                <th>System</th>
                <th>Shared reads</th>
                <th>Personal login (optional)</th>
              </tr>
            </thead>
            <tbody>
              ${sysRow("zenith_cms", "Zenith CMS", `All ${BENCH.cmsPages} pages and ${BENCH.cmsActive} live campaigns`, "1-click Zenith Studio OAuth sign-in")}
              ${sysRow("monday", "Monday.com", `All ${BENCH.mondayItems} items on public team boards`, "Hosted browser sign-in or 1-click bookmark sync")}
              ${sysRow("pumble", "Pumble", "Team channels (never personal 1:1 DMs)", "1-click browser bookmark sync (no owner permissions)")}
              ${sysRow("wordpress", "WordPress", `All ${BENCH.wpPages} published landing pages`, "30-second WordPress Application Password")}
              ${sysRow("checkout", "Amare Checkout", `All ${BENCH.checkoutPages} pages, ${BENCH.checkoutOffers} offers, ${BENCH.checkoutSplitTests} split tests`, "Checkout Admin email and password")}
              ${sysRow("klaviyo_amare", "Klaviyo", `All ${BENCH.klaviyoCampaigns} campaigns, ${BENCH.klaviyoFlows} flows, ${BENCH.klaviyoLists} lists, ${BENCH.klaviyoSegments} segments`, "Private Klaviyo API key for writes")}
              ${sysRow("amare_work_web", "Amare Work", "Private per teammate", "Hosted SMS sign-in with automatic 30-day OAuth renewal", true)}
              ${sysRow("google_workspace", "Gmail &amp; Google Drive", "Private per teammate", opts.googleOAuthReady ? "1-click Sign in with Google" : "Direct Google OAuth (ready once an admin adds the Client ID)", true)}
            </tbody>
          </table>
        </div>
      </section>

      <section class="section" id="benchmarks">
        <div class="sec-head">
          <div>
            <h2 class="t-h2">Benchmarks</h2>
            <p class="t-body">Production timings on Cloudflare Workers against the old local browser MCP scripts. Background sync runs on Cloudflare cron at zero AI token cost.</p>
          </div>
          <div class="legend">
            <span><span class="swatch swatch-z"></span>${esc(opts.brand)} Cloud MCP</span>
            <span><span class="swatch swatch-g"></span>Old local MCPs</span>
          </div>
        </div>
        <div class="panel table-wrap">
          <table class="bench">
            <thead>
              <tr>
                <th>Metric</th>
                <th class="right">Old local</th>
                <th class="right">${esc(opts.brand)} Cloud</th>
                <th class="hide-sm"><span class="sr-only">Comparison</span></th>
                <th class="right">Change</th>
              </tr>
            </thead>
            <tbody>
              ${benchRow({ title: "Agent catch-up", hint: "Lower is faster", old: BENCH.legacySeconds, oldPct: "100%", cloud: `${BENCH.briefWarmMs} warm`, cloudPct: "2%", gain: "700x+ faster" })}
              ${benchRow({ title: "AI tokens per catch-up", hint: "Lower is cheaper", old: BENCH.legacyTokens, oldPct: "100%", cloud: BENCH.tokensPerBrief, cloudPct: "6%", gain: "18x fewer" })}
              ${benchRow({ title: "Checkout pages synced", hint: "Higher is complete", old: "20", oldPct: "7.1%", cloud: `${BENCH.checkoutPages} / ${BENCH.checkoutPages}`, cloudPct: "100%", gain: "100% coverage" })}
              ${benchRow({ title: "CMS landing pages synced", hint: "Higher is complete", old: "30 stale", oldPct: "31.2%", cloud: `${BENCH.cmsPages} / ${BENCH.cmsPages}`, cloudPct: "100%", gain: "100% coverage" })}
            </tbody>
          </table>
        </div>

        <details class="disclose" style="margin-top:16px">
          <summary>Full 9-source comparison ${ICONS.chevron}</summary>
          <div class="panel table-wrap" style="margin-top:12px">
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
                <tr><td class="ink">Sync cadence (Manila work hours)</td><td>Manual only</td><td>Chat every 5m, CMS/Monday/WP/Klaviyo/Google every 30m, Checkout every 4h</td><td class="right"><span class="gain">0 AI tokens</span></td></tr>
                <tr><td class="ink">Cross-source search (FTS5 v2)</td><td>None</td><td>${BENCH.searchWarmMs} warm across all 9 systems</td><td class="right"><span class="gain">All-in-one</span></td></tr>
                <tr><td class="ink">Klaviyo coverage</td><td>100 campaigns, 10 lists, 10 segments</td><td>${BENCH.klaviyoCampaigns} campaigns, ${BENCH.klaviyoFlows} flows, ${BENCH.klaviyoLists} lists, ${BENCH.klaviyoSegments} segments</td><td class="right"><span class="gain">2.3x to 4.5x</span></td></tr>
                <tr><td class="ink">Monday.com coverage</td><td>Missing columns, corrupted updates</td><td>${BENCH.mondayItems} items, all columns, 0 corrupted updates</td><td class="right"><span class="gain">100% clean</span></td></tr>
                <tr><td class="ink">WordPress coverage</td><td>Local timestamps, no delete tracking</td><td>${BENCH.wpPages} pages, UTC normalized, PHT display</td><td class="right"><span class="gain">Exact</span></td></tr>
                <tr><td class="ink">Hosting cost (15-person team)</td><td>Local Chrome RAM per laptop</td><td>$5/mo Cloudflare Workers Paid ($0 extra on Amare CF)</td><td class="right"><span class="gain">Shared once</span></td></tr>
              </tbody>
            </table>
          </div>
        </details>
      </section>

      ${siteFooter(opts.brand)}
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
    const warn = s.status !== "complete" ? `<span class="sep" aria-hidden="true">&middot;</span><span class="status-err">Sync ${esc(s.status)}</span>` : "";
    return `<span title="${esc(ph)}">${prefix} ${esc(age || ph)}</span>${warn}`;
  };

  const expiryLine = (v: VaultSummary | undefined): string => {
    if (!v?.expiresAt) return "";
    const days = Math.round((Date.parse(v.expiresAt) - Date.now()) / 86400_000);
    if (!Number.isFinite(days)) return "";
    const ph = formatPhTime(v.expiresAt) || v.expiresAt;
    if (days <= 3) return `<span class="status-err" title="${esc(ph)}">Renews in ${Math.max(0, days)}d</span>`;
    return `<span title="${esc(ph)}">Session valid ~${days}d</span>`;
  };

  const identityOf = (v: VaultSummary | undefined): string => {
    if (!v?.connected) return "";
    const m = v.meta || {};
    const who = m.email || m.username || m.userName || m.workspaceId;
    const via = KIND_LABELS[v.kind] || "";
    const parts = [who ? String(who) : "", via].filter(Boolean);
    return parts.length ? `<span>${esc(parts.join(" "))}</span>` : "";
  };

  const statusPill = (v: VaultSummary | undefined): { html: string; state: "connected" | "shared" | "missing" } => {
    if (!v || !v.connected) {
      return { html: '<span class="status"><span class="dot dot-miss"></span>Not connected</span>', state: "missing" };
    }
    if (v.scope === "workspace" && opts.editingScope === "personal") {
      return { html: '<span class="status"><span class="dot dot-shared"></span>Shared read active</span>', state: "shared" };
    }
    return { html: '<span class="status"><span class="dot dot-ok"></span>Connected</span>', state: "connected" };
  };

  const testBtn = (svc: ServiceId, v: VaultSummary | undefined) =>
    v?.connected
      ? `<form method="POST" action="/connections/test">${scopeInput}<input type="hidden" name="service" value="${esc(svc)}"><button class="btn btn-ghost btn-sm" type="submit">Test live</button></form>`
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
    needsAttention: boolean;
    html: string;
  }

  const buildServiceRow = (o: {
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
    const toggleId = `shelf-${o.id}`;
    const toggleLabel = isConnected ? "Manage" : "Connect";
    const subLine = metaItems.length ? metaItems.join('<span class="sep" aria-hidden="true">&middot;</span>') : o.blurb;

    const html = `<div class="svc" id="svc-${esc(o.id)}">
      <input class="shelf-toggle" type="checkbox" id="${esc(toggleId)}" aria-label="${toggleLabel} ${esc(o.name)}" ${o.forceOpen ? "checked" : ""}>
      <div class="svc-row">
        ${iconTile(o.id, 32, o.name)}
        <div class="svc-main">
          <div class="svc-line"><h3 class="svc-name">${esc(o.name)}</h3>${pill.html}</div>
          <p class="svc-sub">${subLine}</p>
        </div>
        <div class="svc-actions">
          ${o.primaryCta || ""}
          ${testBtn(o.id, v)}
          <label class="btn btn-secondary btn-sm shelf-btn" for="${esc(toggleId)}">${toggleLabel}${ICONS.chevron}</label>
        </div>
      </div>
      <div class="shelf">
        ${metaItems.length ? `<p class="shelf-desc">${o.blurb}</p>` : ""}
        ${o.manageBody}
        ${
          disconnect
            ? `<div class="shelf-danger">
                <div><p class="t-h3">Disconnect ${esc(o.name)}</p><p class="t-meta">Removes the saved credentials from this vault.</p></div>
                ${disconnect}
              </div>`
            : ""
        }
      </div>
    </div>`;

    return { id: o.id, name: o.name, needsAttention: !isConnected, html };
  };

  const bookmarkletGuide = (serviceLabel: string, appUrl: string, snippet: string, hintId: string) => `
    <div class="bm">
      <div class="bm-step">
        <p class="bm-title"><span class="step-n">1</span>Show bookmarks bar</p>
        <p class="t-meta">Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> on Windows or <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> on Mac.</p>
      </div>
      <div class="bm-step">
        <p class="bm-title"><span class="step-n">2</span>Drag to bookmarks bar</p>
        <a class="drag-pill" href="${esc(snippet)}" data-drag-hint="${esc(hintId)}" title="Drag me to your bookmarks bar"><span class="drag-grip">${ICONS.grip}</span>Sync ${esc(serviceLabel)}</a>
        <p id="${esc(hintId)}" class="t-meta" hidden>Drag this up to your bookmarks bar instead of clicking it here.</p>
      </div>
      <div class="bm-step">
        <p class="bm-title"><span class="step-n">3</span>Open ${esc(serviceLabel)}, click it</p>
        <a class="btn btn-secondary btn-xs" href="${esc(appUrl)}" target="_blank" rel="noreferrer">Open ${esc(serviceLabel)} ${ICONS.arrow}</a>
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

  const rows: SvcRowDef[] = [
    buildServiceRow({
      id: "zenith_cms",
      name: "Zenith CMS",
      blurb: "Official 1-click OAuth sign-in using your normal Zenith Studio editor account.",
      syncSrc: "cms",
      primaryCta: `<a class="btn ${cmsV?.scope === opts.editingScope ? "btn-ghost" : "btn-primary"} btn-sm" href="/connect/zenith-cms/start?scope=${esc(opts.editingScope)}">${cmsV?.scope === opts.editingScope ? "Reconnect" : "Sign in with Zenith CMS"}</a>`,
      manageBody: `<form method="POST" action="/connections/save">
        ${scopeInput}<input type="hidden" name="service" value="zenith_cms">
        <div class="field"><label>Or paste a Personal Access Token</label><input type="password" name="accessToken" placeholder="emdash_..." required></div>
        <button class="btn btn-secondary btn-sm" type="submit">Save token</button>
      </form>`,
    }),
    buildServiceRow({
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
            <button class="btn ${awV?.scope === opts.editingScope ? "btn-secondary" : "btn-primary"} btn-sm" type="submit">Send SMS code</button>
            <a class="btn btn-ghost btn-sm" href="/connect/amare-work/start?scope=${esc(opts.editingScope)}">Use OAuth sign-in instead</a>
          </div>
        </form>
        ${
          opts.smsPending
            ? `<form method="POST" action="/connect/amare-work/sms-verify" class="otp">
                ${scopeInput}
                <p class="t-h3">Enter the 6-digit code we sent by SMS</p>
                <div class="row">
                  <input class="otp-input" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="000000" required autofocus aria-label="6-digit SMS code">
                  <button class="btn btn-primary" type="submit">Verify code</button>
                </div>
              </form>`
            : `<details class="disclose"><summary>Already have a 6-digit SMS code? ${ICONS.chevron}</summary>
                <form method="POST" action="/connect/amare-work/sms-verify" class="row" style="margin-top:10px">
                  ${scopeInput}
                  <input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="6-digit SMS code" required style="max-width:200px" aria-label="6-digit SMS code">
                  <button class="btn btn-secondary btn-sm" type="submit">Verify code</button>
                </form>
              </details>`
        }`,
    }),
    buildServiceRow({
      id: "monday",
      name: "Monday.com",
      blurb: "Sign in with your normal Monday email and password, or use the 1-click bookmark if you sign in with Google.",
      syncSrc: "monday",
      manageBody: `<form method="POST" action="/connect/monday/login" class="stack-3">
          ${scopeInput}
          <div class="field-row">
            <div class="field"><label>Monday email</label><input type="email" name="email" value="${esc(opts.user.email)}" required></div>
            <div class="field"><label>Monday password</label><input type="password" name="password" placeholder="Your Monday password" required></div>
          </div>
          <button class="btn ${monV?.scope === opts.editingScope ? "btn-secondary" : "btn-primary"} btn-sm" type="submit">Sign in to Monday</button>
        </form>
        <div class="shelf-split">
          <p class="t-h3">Sign in to Monday with Google? Use the sync bookmark.</p>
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
    buildServiceRow({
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
    rows.push(
      buildServiceRow({
        id: "google_workspace",
        name: "Google Workspace",
        blurb: "Direct Google OAuth 2.0 for your private Gmail and Google Drive. No third-party middleware.",
        syncSrc: "gmail",
        primaryCta: opts.googleOAuthReady
          ? `<form method="POST" action="/connect/google/start"><button class="btn ${googleV?.connected ? "btn-ghost" : "btn-primary"} btn-sm" type="submit">${googleV?.connected ? "Reconnect" : "Sign in with Google"}</button></form>`
          : '<span class="t-meta" style="padding-right:6px">Needs admin setup</span>',
        manageBody: opts.googleOAuthReady
          ? `<p class="shelf-desc">Click <span class="ink">Sign in with Google</span> to connect the <span class="mono">${esc(opts.user.email)}</span> inbox and Drive.</p>`
          : opts.user.role === "admin"
            ? `<p class="shelf-desc">Admin setup (1 time): create a Google Cloud Web OAuth Client ID with redirect URI <code>${esc(opts.issuer)}/connect/google/callback</code>, then set <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> on the auth and mcp workers.</p>`
            : `<p class="shelf-desc">Your Zenith admin has not turned on direct Google OAuth yet. Ask them to add the Google Cloud OAuth Client ID.</p>`,
      }),
    );
  }

  rows.push(
    buildServiceRow({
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
    buildServiceRow({
      id: "checkout",
      name: "Amare Checkout",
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
    buildServiceRow({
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
    buildServiceRow({
      id: "github_amare",
      name: "GitHub",
      blurb: "Personal fine-grained token for repo, PR, and workflow tools.",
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

  const needsSetup = rows.filter((c) => c.needsAttention);
  const alreadyConnected = rows.filter((c) => !c.needsAttention);

  const activeTokens = opts.tokens.filter((t) => !t.revoked_at);
  const tokenRows = activeTokens
    .map(
      (t) => `<tr>
        <td><span class="cell-svc">${iconTile("terminal", 22)}${esc(t.label)}</span></td>
        <td><code>${esc(t.token_prefix)}...</code></td>
        <td class="mono num">${esc(t.created_at.slice(0, 10))}</td>
        <td>${t.last_used_at ? esc(formatRelativeAge(t.last_used_at) || t.last_used_at.slice(0, 10)) : "Never"}</td>
        <td class="right"><form method="POST" action="/tokens/revoke" style="margin:0"><input type="hidden" name="tokenId" value="${esc(t.id)}"><button class="btn btn-ghost-danger btn-sm" type="submit" data-confirm="Revoke token '${esc(t.label)}'? Any agent using it will stop working immediately.">Revoke</button></form></td>
      </tr>`,
    )
    .join("");

  const revealBanner = opts.revealItem
    ? `<div class="reveal" role="status">
        <div class="reveal-head">${ICONS.key}<span><strong>${esc(opts.revealItem.label)}</strong> <span class="t-meta">Shown once. Copy it now.</span></span></div>
        ${copyField("revealVal", opts.revealItem.value, "Copy", { primary: true, ariaLabel: opts.revealItem.label })}
        ${opts.revealItem.kind === "token" ? copyField("revealEnvLine", "ZENITH_MCP_TOKEN=" + opts.revealItem.value, "Copy env var", { ariaLabel: "Environment variable line" }) : ""}
      </div>`
    : "";

  const teamCount = opts.teamUsers?.length ?? 0;
  const adminNavTabs =
    opts.user.role === "admin"
      ? `<nav class="tabs" aria-label="Vault scope">
          <a class="tab" href="/connections?scope=personal" ${opts.activeTab === "personal" ? 'aria-current="page"' : ""}>My connections</a>
          <a class="tab" href="/connections?scope=workspace" ${opts.activeTab === "workspace" ? 'aria-current="page"' : ""}>Shared workspace</a>
          <a class="tab" href="/connections?scope=team" ${opts.activeTab === "team" ? 'aria-current="page"' : ""}>Team${opts.teamUsers ? ` <span class="tab-count">${teamCount}</span>` : ""}</a>
        </nav>`
      : `<div class="tabs-rule"></div>`;

  const teamSection =
    opts.activeTab === "team" && opts.user.role === "admin" && opts.teamUsers
      ? `<section class="group">
          <div class="group-head">
            <h2 class="group-title">Members <span class="group-count">${opts.teamUsers.length}</span></h2>
            <span class="group-hint">Disabling a teammate revokes their sessions, API tokens, and OAuth grants.</span>
          </div>
          <div class="panel">
            <form method="POST" action="/admin/users/invite-link" class="panel-form">
              <span class="panel-form-icon" aria-hidden="true">${ICONS.mail}</span>
              <input type="email" name="email" placeholder="teammate@amaregroup.ph" required aria-label="Teammate email">
              <select name="role" aria-label="Role">
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </select>
              <button class="btn btn-primary btn-sm" type="submit">Generate invite link</button>
            </form>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th class="right"><span class="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  ${opts.teamUsers
                    .map(
                      (u) => `<tr>
                        <td style="height:56px"><div class="cell-person"><span class="avatar avatar-lg" aria-hidden="true">${esc(initials(u.name || u.email))}</span><div><div class="name">${esc(u.name)}</div><div class="mono">${esc(u.email)}</div></div></div></td>
                        <td>${u.role === "admin" ? "Admin" : "Member"}</td>
                        <td>${u.status === "active" ? '<span class="status"><span class="dot dot-ok"></span>Active</span>' : '<span class="status"><span class="dot dot-err"></span>Disabled</span>'}</td>
                        <td class="right">
                          ${
                            u.id !== opts.user.id
                              ? `<div class="cell-actions">
                                  <form method="POST" action="/admin/users/reset-link">
                                    <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                    <button class="btn btn-ghost btn-sm" type="submit">Reset link</button>
                                  </form>
                                  <form method="POST" action="/admin/users/update">
                                    <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                    <input type="hidden" name="role" value="${u.role === "admin" ? "member" : "admin"}">
                                    <button class="btn btn-ghost btn-sm" type="submit">${u.role === "admin" ? "Demote" : "Make admin"}</button>
                                  </form>
                                  <form method="POST" action="/admin/users/update">
                                    <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                    <input type="hidden" name="status" value="${u.status === "active" ? "disabled" : "active"}">
                                    <button class="btn ${u.status === "active" ? "btn-ghost-danger" : "btn-ghost"} btn-sm" type="submit" data-confirm="${u.status === "active" ? `Disable ${esc(u.email)} and revoke all their tokens and sessions?` : `Re-enable ${esc(u.email)}?`}">${u.status === "active" ? "Disable" : "Re-enable"}</button>
                                  </form>
                                </div>`
                              : '<span class="t-meta">You</span>'
                          }
                        </td>
                      </tr>`,
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </div>
          <p class="t-meta" style="margin-top:10px">Invite links are single use, locked to an @amaregroup.ph email, and expire after 7 days. Send them on Pumble.</p>
        </section>`
      : "";

  const tokensSection =
    opts.activeTab === "personal"
      ? `<section class="group">
          <div class="group-head">
            <h2 class="group-title">Personal API tokens</h2>
            <span class="group-hint">For coding agents. ChatGPT and Claude web sign in with OAuth.</span>
          </div>
          <div class="panel">
            <form method="POST" action="/tokens/create" class="panel-form">
              <input name="label" type="text" placeholder="Device label, e.g. macbook-codex" required aria-label="Token label">
              <button class="btn btn-primary btn-sm" type="submit">Create token</button>
            </form>
            ${
              activeTokens.length > 0
                ? `<div class="table-wrap"><table><thead><tr><th>Label</th><th>Prefix</th><th>Created</th><th>Last used</th><th class="right"><span class="sr-only">Action</span></th></tr></thead><tbody>${tokenRows}</tbody></table></div>`
                : `<p class="panel-empty">No personal tokens yet. Create one above for Codex, Claude Code, or Cursor.</p>`
            }
          </div>
        </section>`
      : "";

  const servicesBody =
    opts.activeTab === "team"
      ? teamSection
      : `
        ${
          needsSetup.length > 0
            ? `<section class="group">
                <div class="group-head">
                  <h2 class="group-title">Available to connect <span class="group-count">${needsSetup.length}</span></h2>
                  <span class="group-hint">Optional. For private DMs, inbox, or edits under your own name.</span>
                </div>
                <div class="panel">${needsSetup.map((c) => c.html).join("")}</div>
              </section>`
            : ""
        }
        ${
          alreadyConnected.length > 0
            ? `<section class="group">
                <div class="group-head">
                  <h2 class="group-title">Connected <span class="group-count">${alreadyConnected.length}</span></h2>
                  <span class="group-hint">Test live to verify a session. Manage to update or disconnect.</span>
                </div>
                <div class="panel">${alreadyConnected.map((c) => c.html).join("")}</div>
              </section>`
            : ""
        }
        ${tokensSection}`;

  const pageSub =
    opts.activeTab === "workspace"
      ? `Shared company vault. Credentials saved here power background sync and shared reads for every teammate on ${esc(opts.brand)}.`
      : opts.activeTab === "team"
        ? "Invite teammates, issue 1-time reset links, and manage access."
        : `${alreadyConnected.length} connected, ${needsSetup.length} available. Every credential is encrypted with AES-256-GCM.`;

  return pageShell(
    `Connections | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "connections", opts.user)}
    <main id="main" class="shell">
      <section class="page-head">
        <div class="ph-row">
          <h1 class="t-title">${opts.activeTab === "team" ? "Team" : "Connections"}</h1>
          <div class="url-chip" title="MCP endpoint">
            <span class="dot dot-ok" aria-hidden="true"></span>
            <input id="connMcpUrl" type="text" readonly spellcheck="false" value="${esc(opts.mcpUrl)}" aria-label="MCP Endpoint URL" style="width:${Math.min(Math.max(opts.mcpUrl.length, 12), 48)}ch">
            <button class="icon-btn" type="button" data-copy-target="connMcpUrl" aria-label="Copy MCP URL">${ICONS.copy}</button>
          </div>
        </div>
        <p class="ph-sub">${pageSub}</p>
        ${adminNavTabs}
        ${opts.flash ? `<div class="notice notice-ok" role="status" style="margin:20px 0 0">${ICONS.check}<span>${esc(opts.flash)}</span></div>` : ""}
        ${opts.error ? `<div class="notice notice-err" role="alert" style="margin:20px 0 0">${esc(opts.error)}</div>` : ""}
        ${revealBanner}
      </section>

      ${servicesBody}

      ${siteFooter(opts.brand)}
    </main>`,
  );
}
