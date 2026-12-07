/**
 * Color parsing for highlight colors: #rgb, #rrggbb and CSS color names.
 * Pure helpers, no VS Code dependency.
 */

export const DEFAULT_HIGHLIGHT_COLOR = '#ffea00';

/** CSS Color Module Level 4 named colors (lowercase name -> rrggbb). */
const NAMED_COLORS: Record<string, string> = Object.fromEntries(
  ('aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,' +
    'black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,' +
    'cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,' +
    'crimson:dc143c,cyan:00ffff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,' +
    'darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,' +
    'darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,' +
    'darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,' +
    'deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,' +
    'floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,' +
    'goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,' +
    'indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,' +
    'lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,lightcyan:e0ffff,' +
    'lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,' +
    'lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899,lightslategrey:778899,' +
    'lightsteelblue:b0c4de,lightyellow:ffffe0,lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,' +
    'maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,' +
    'mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,' +
    'mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,' +
    'navajowhite:ffdead,navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,' +
    'orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,' +
    'palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,' +
    'powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,' +
    'saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,' +
    'silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,' +
    'springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,' +
    'turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,yellow:ffff00,' +
    'yellowgreen:9acd32')
    .split(',')
    .map(entry => entry.split(':'))
);

/**
 * Accepts #rgb or #rrggbb (any case, the # is optional) and returns lowercase
 * #rrggbb, or undefined when the value is not a hex color.
 */
export function normalizeHexColor(value: string | undefined): string | undefined {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((value ?? '').trim());
  if (!match) {
    return undefined;
  }
  const hex = match[1].toLowerCase();
  return '#' + (hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex);
}

/**
 * Accepts a hex color or a CSS color name (any case) and returns lowercase
 * #rrggbb, or undefined when the value is not a valid color.
 */
export function normalizeColor(value: string | undefined): string | undefined {
  const text = (value ?? '').trim();
  // Names are checked first; no CSS color name is also a valid 3- or 6-digit hex value.
  const named = NAMED_COLORS[text.toLowerCase()];
  if (named) {
    return '#' + named;
  }
  return normalizeHexColor(text);
}

/** #rrggbb -> rgba() string with the given opacity. Invalid input falls back to the default color. */
export function toRgba(color: string, alpha: number): string {
  const hex = (normalizeColor(color) ?? DEFAULT_HIGHLIGHT_COLOR).slice(1);
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** The colors offered by the color picker and the context-menu submenu (single source of truth). */
export const HIGHLIGHT_COLORS = [
  { name: 'Yellow', label: '🟨 Yellow', value: '#ffea00', description: 'Bright yellow marker' },
  { name: 'Cyan', label: '🟦 Cyan', value: '#00e5ff', description: 'Vibrant cyan marker' },
  { name: 'Green', label: '🟩 Green', value: '#00e676', description: 'Bright green marker' },
  { name: 'Orange', label: '🟧 Orange', value: '#ff7043', description: 'Coral/orange marker' },
  { name: 'Pink', label: '🌸 Pink', value: '#ff4081', description: 'Vibrant pink marker' },
  { name: 'Purple', label: '🟪 Purple', value: '#e040fb', description: 'Vivid purple marker' },
] as const;

/**
 * Opacity of the marker background: nearly solid, so the color is vivid on both
 * dark and light themes, with just enough blending to avoid a harsh edge.
 */
export const HIGHLIGHT_OPACITY = 0.9;

function relativeLuminance(hex: string): number {
  const channel = (i: number): number => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast ratio between two colors (1 to 21). */
export function contrastRatio(colorA: string, colorB: string): number {
  const a = relativeLuminance(normalizeColor(colorA) ?? DEFAULT_HIGHLIGHT_COLOR);
  const b = relativeLuminance(normalizeColor(colorB) ?? DEFAULT_HIGHLIGHT_COLOR);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * Text color for characters on a marker background: black or white, whichever
 * reads better, like ink on a highlighter pen. Comment text is usually a muted
 * color that would be unreadable on a vivid background.
 */
export function readableTextColor(background: string): string {
  return contrastRatio(background, '#000000') >= contrastRatio(background, '#ffffff') ? '#000000' : '#ffffff';
}
