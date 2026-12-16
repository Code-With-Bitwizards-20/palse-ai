import type { TranscriptSegment, CaptionStyleConfig } from '@shorts/shared';
import { getSubtitleTheme, type SubtitleThemeId } from '@shorts/video-config';

/**
 * Convert #RRGGBB + optional alpha (0=transparent, 1=opaque) to ASS &HAABBGGRR
 */
export function hexToAssColor(hex: string, opacity: number = 1): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '&H00FFFFFF';
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  // ASS alpha: 00 = fully opaque, FF = fully transparent
  const clampedOpacity = Math.max(0, Math.min(1, opacity));
  const assAlpha = Math.round((1 - clampedOpacity) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${assAlpha}${b}${g}${r}`.toUpperCase();
}

function sanitizeAssText(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/[{}]/g, '').trim();
}

/**
 * Convert seconds (float) to ASS timestamp format: H:MM:SS.CC (centiseconds)
 */
export function formatAssTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const centis = Math.floor((s % 1) * 100);

  return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

/**
 * Convert seconds to SRT timestamp format: HH:MM:SS,mmm
 */
export function formatSrtTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const millis = Math.floor((s % 1) * 1000);

  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

/**
 * Convert seconds to VTT timestamp format: HH:MM:SS.mmm
 */
export function formatVttTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const millis = Math.floor((s % 1) * 1000);

  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export interface AssGeneratorOptions {
  themeId: SubtitleThemeId | string;
  playResX?: number; // 1080 default
  playResY?: number; // 1920 default
  clipStartTime?: number; // offset to align with clip boundary
  captionStyle?: CaptionStyleConfig;
}

/**
 * Generates an Advanced SubStation Alpha (.ass) subtitle file content
 * with true karaoke word highlights, custom draggable \pos(x,y) placement,
 * background pill/box support, and platform safe margins.
 */
export function generateAssSubtitles(
  segments: TranscriptSegment[],
  options: AssGeneratorOptions
): string {
  const theme = getSubtitleTheme(options.themeId);
  const cs = options.captionStyle;
  const playResX = options.playResX || 1080;
  const playResY = options.playResY || 1920;
  const clipStart = options.clipStartTime || 0;

  // Scale proportionally relative to the minor axis so 1080x1920 and 1920x1080 look balanced
  const scale = Math.min(playResX, playResY) / 1080;
  const baseFontSize = cs?.fontSize && cs.fontSize >= 18 ? cs.fontSize : theme.fontSizeAss;
  const scaledFontSize = Math.round(baseFontSize * scale);
  const scaledMarginV = Math.round(theme.marginV * scale);
  const scaledMarginL = Math.round(64 * scale);
  const scaledMarginR = Math.round(64 * scale);

  const fontName = (cs?.fontFamily || theme.fontFamily).split(',')[0].trim();
  const primaryColor = cs?.textColor ? hexToAssColor(cs.textColor, 1) : theme.primaryColorAss;
  const secondaryColor = cs?.highlightColor ? hexToAssColor(cs.highlightColor, 1) : theme.secondaryColorAss;

  const hasCustomBg = cs?.backgroundOpacity !== undefined && cs.backgroundOpacity > 0.05;
  const borderStyle = hasCustomBg ? 3 : 1; // 3 = opaque box in libass, 1 = stroke + shadow
  const outlineColor = hasCustomBg
    ? hexToAssColor(cs?.backgroundColor || '#000000', cs?.backgroundOpacity ?? 0.75)
    : theme.outlineColorAss;
  const backColor = hasCustomBg
    ? hexToAssColor(cs?.backgroundColor || '#000000', cs?.backgroundOpacity ?? 0.75)
    : theme.backColorAss;
  const scaledOutline = hasCustomBg ? Math.round(12 * scale) : Math.round(theme.outlineWidth * scale);
  const scaledShadow = hasCustomBg ? 0 : Math.round(theme.shadowDepth * scale);

  // Compute ASS alignment + optional absolute \pos(x,y) from draggable percentages
  const alignCode = cs?.textAlign === 'left' ? 4 : cs?.textAlign === 'right' ? 6 : 5;
  const hasCustomPos = cs?.xPercent !== undefined || cs?.yPercent !== undefined;
  const posX = Math.round((Math.max(5, Math.min(95, cs?.xPercent ?? 50)) / 100) * playResX);
  const posY = Math.round((Math.max(5, Math.min(95, cs?.yPercent ?? 78)) / 100) * playResY);
  const posOverrideTag = hasCustomPos ? `{\\an${alignCode}\\pos(${posX},${posY})}` : '';

  const useUppercase = cs?.uppercase ?? theme.capitalization === 'uppercase';

  const header = `[Script Info]
; Script generated by PulseCut AI Cloud Media Worker
ScriptType: v4.00+
PlayResX: ${playResX}
PlayResY: ${playResY}
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${fontName},${scaledFontSize},${primaryColor},${secondaryColor},${outlineColor},${backColor},-1,0,0,0,100,100,0,0,${borderStyle},${scaledOutline},${scaledShadow},${hasCustomPos ? alignCode : theme.alignment},${scaledMarginL},${scaledMarginR},${hasCustomPos ? 20 : scaledMarginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const dialogueLines: string[] = [];

  for (const seg of segments) {
    if (!seg.words || seg.words.length === 0) {
      if (seg.text && seg.text.trim()) {
        const start = formatAssTime(Math.max(0, seg.start - clipStart));
        const end = formatAssTime(Math.max(0, seg.end - clipStart));
        const rawText = sanitizeAssText(seg.text);
        const text = useUppercase ? rawText.toUpperCase() : rawText;
        dialogueLines.push(`Dialogue: 0,${start},${end},Default,,0,0,0,,${posOverrideTag}${text}`);
      }
      continue;
    }

    // Group words into bite-sized short-form caption batches (e.g. 2 to 4 words per line)
    const wordsPerGroup = theme.wordsPerCaptionGroup || 3;
    for (let i = 0; i < seg.words.length; i += wordsPerGroup) {
      const groupWords = seg.words.slice(i, i + wordsPerGroup);
      const groupStart = Math.max(0, groupWords[0].start - clipStart);
      const groupEnd = Math.max(0, groupWords[groupWords.length - 1].end - clipStart);

      // Karaoke tags construction: {\k<duration_in_centiseconds>}word
      let formattedText = posOverrideTag;
      if (theme.animationStyle === 'karaoke-pop' || theme.id === 'karaoke-highlight') {
        for (const w of groupWords) {
          const durationCentis = Math.max(5, Math.round((w.end - w.start) * 100));
          const clean = sanitizeAssText(w.word);
          const cleanWord = useUppercase ? clean.toUpperCase() : clean;
          formattedText += `{\\k${durationCentis}}${cleanWord} `;
        }
      } else {
        const joined = groupWords.map((w) => sanitizeAssText(w.word)).join(' ');
        formattedText += useUppercase ? joined.toUpperCase() : joined;
      }

      dialogueLines.push(
        `Dialogue: 0,${formatAssTime(groupStart)},${formatAssTime(groupEnd)},Default,,0,0,0,,${formattedText.trim()}`
      );
    }
  }

  return header + dialogueLines.join('\n');
}

/**
 * Generate standard SRT format subtitles
 */
export function generateSrtSubtitles(
  segments: TranscriptSegment[],
  clipStartTime: number = 0
): string {
  let srt = '';
  let index = 1;

  for (const seg of segments) {
    if (!seg.text || !seg.text.trim()) continue;
    const start = formatSrtTime(Math.max(0, seg.start - clipStartTime));
    const end = formatSrtTime(Math.max(0, seg.end - clipStartTime));

    srt += `${index}\n${start} --> ${end}\n${seg.text.trim()}\n\n`;
    index++;
  }

  return srt;
}

/**
 * Generate WebVTT format subtitles for HTML5 video player previews
 */
export function generateVttSubtitles(
  segments: TranscriptSegment[],
  clipStartTime: number = 0
): string {
  let vtt = 'WEBVTT\n\n';

  for (const seg of segments) {
    if (!seg.text || !seg.text.trim()) continue;
    const start = formatVttTime(Math.max(0, seg.start - clipStartTime));
    const end = formatVttTime(Math.max(0, seg.end - clipStartTime));

    vtt += `${start} --> ${end}\n${seg.text.trim()}\n\n`;
  }

  return vtt;
}
