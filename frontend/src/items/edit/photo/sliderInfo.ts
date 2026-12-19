/**
 * @file sliderInfo.ts
 * @description What every slider of the editor looks like and says: its icon and a one-line hint of what it does ("Lifts or deepens the darkest areas"), shown under its label. One table, so the global sliders, a mask's own adjustments and the tool settings say the same thing for the same idea.
 * Used by: tools.ts and localTools.ts (the slider definitions), the looks section.
 */
import {
  Aperture,
  ArrowDownToLine,
  ArrowUpToLine,
  Blend,
  Circle,
  CircleDashed,
  CloudFog,
  Contrast,
  Droplet,
  Droplets,
  Focus,
  Gauge,
  Grid3x3,
  Grip,
  Moon,
  MoonStar,
  Palette,
  Rainbow,
  Ruler,
  Scale,
  Scan,
  Sparkle,
  Sparkles,
  Sun,
  SunDim,
  SunMedium,
  Thermometer,
  Triangle,
  Waves,
  type LucideIcon,
} from '@/items/icons/lucide';

export interface SliderInfo {
  icon: LucideIcon;
  hint: string;
}

const INFO = {
  exposure: { icon: Aperture, hint: 'Brightens or darkens the whole photo' },
  contrast: { icon: Contrast, hint: 'Pushes darks and lights apart, or together' },
  highlights: { icon: Sun, hint: 'Recovers or brightens the brightest areas' },
  shadows: { icon: Moon, hint: 'Lifts or deepens the darkest areas' },
  whites: { icon: ArrowUpToLine, hint: 'Sets where pure white begins' },
  blacks: { icon: ArrowDownToLine, hint: 'Sets where pure black begins' },
  temp: { icon: Thermometer, hint: 'Cooler and bluer, or warmer and yellower' },
  tint: { icon: Droplets, hint: 'Greener, or more magenta' },
  vibrance: { icon: Sparkle, hint: 'Strengthens muted colors, spares skin and strong ones' },
  saturation: { icon: Droplet, hint: 'Makes every color stronger or weaker' },
  clarity: { icon: Focus, hint: 'Adds or softens punch in midtone detail' },
  texture: { icon: Grid3x3, hint: 'Brings out or smooths fine detail like skin and leaves' },
  dehaze: { icon: CloudFog, hint: 'Cuts through haze; to the left adds atmosphere' },
  vignette: { icon: Scan, hint: 'Darkens or lightens the corners' },
  grain: { icon: Grip, hint: 'Adds film-like grain' },
  grainSize: { icon: Circle, hint: 'Fine grain, or coarse like a fast film' },
  grainRoughness: { icon: Waves, hint: 'Even grain, or clumped and irregular' },
  grainColor: { icon: Palette, hint: 'Grey grain, or the colored grain of color film' },
  halation: { icon: SunMedium, hint: 'A red glow around bright lights, as film without a backing shows' },
  halationRadius: { icon: CircleDashed, hint: 'How far the glow spreads' },
  halationThreshold: { icon: Sun, hint: 'How bright a light must be to glow' },
  halationColor: { icon: Palette, hint: 'Deep red, or orange' },
  bloom: { icon: Sparkles, hint: 'A soft glow around highlights, like a diffusion filter' },
  bloomRadius: { icon: CircleDashed, hint: 'How far the glow spreads' },
  bloomWarmth: { icon: Thermometer, hint: 'A cooler or warmer glow' },
  sharpen: { icon: Triangle, hint: 'Crisps edges in the saved photo' },
  'curve-highlights': { icon: Sun, hint: 'Bends the curve in the brightest quarter' },
  'curve-lights': { icon: SunDim, hint: 'Bends the curve in the light midtones' },
  'curve-darks': { icon: MoonStar, hint: 'Bends the curve in the dark midtones' },
  'curve-shadows': { icon: Moon, hint: 'Bends the curve in the darkest quarter' },
  hue: { icon: Rainbow, hint: 'Shifts this color toward its neighbours' },
  'band-saturation': { icon: Droplet, hint: 'Makes this color stronger or weaker' },
  luminance: { icon: SunDim, hint: 'Makes this color lighter or darker' },
  bw: { icon: Contrast, hint: 'How light this color turns in black and white' },
  'grading-hue': { icon: Rainbow, hint: 'The color laid into this range' },
  strength: { icon: Droplet, hint: 'How much of that color' },
  'grading-luminance': { icon: SunDim, hint: 'Lightens or darkens this range' },
  balance: { icon: Scale, hint: 'To the right, the highlights color reaches further down' },
  blending: { icon: Blend, hint: 'How far the shadows and highlights colors overlap' },
  straighten: { icon: Ruler, hint: 'Levels a tilted horizon; the crop keeps clear of empty corners' },
  amount: { icon: Gauge, hint: 'How strongly it applies' },
  size: { icon: Circle, hint: 'The size of the circle on the photo' },
  feather: { icon: CircleDashed, hint: 'How softly the edge fades out' },
  opacity: { icon: Droplet, hint: 'How much of the fix shows' },
  flow: { icon: Waves, hint: 'How much each stroke adds' },
  from: { icon: Moon, hint: 'The darkest tone the mask takes' },
  to: { icon: Sun, hint: 'The brightest tone the mask takes' },
  smooth: { icon: CircleDashed, hint: 'How softly the range fades at its ends' },
  range: { icon: Rainbow, hint: 'How close a color must be to the picked one' },
} satisfies Record<string, SliderInfo>;

/** The icon and hint of a slider, by the name of what it changes ("exposure", "curve-lights", "feather"). */
export function sliderInfo(key: string): Partial<SliderInfo> {
  return (INFO as Record<string, SliderInfo>)[key] ?? {};
}
