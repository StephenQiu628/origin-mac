import type { FitTableRow } from '../types/origin';
import { parseOriginRichText } from './palettesAndPresets';
import type { RichTextSpan } from './palettesAndPresets';

export interface WrappedRichLine { spans: RichTextSpan[]; width: number }

/** Conservative font advances avoid reliance on a browser-only measurement API during SVG export. */
function advance(char: string, mode: RichTextSpan['mode'], fontSize: number): number {
  const em = char === '\u200b' ? 0 : /\s/.test(char) ? 0.4 : char.codePointAt(0)! > 255 ? 1.1
    : /[MWmw@%]/.test(char) ? 1 : /[ilI1.,:;!'|]/.test(char) ? 0.4 : 0.7;
  return em * fontSize * (mode === 'sup' || mode === 'sub' ? 0.73 : 1) * (mode === 'bold' ? 1.08 : 1);
}

/** Break visible rich-text characters; every character and superscript/subscript mode is retained. */
export function wrapFitText(text: string, width: number, fontSize: number): WrappedRichLine[] {
  const lines: WrappedRichLine[] = [];
  let pending: { char: string; mode: RichTextSpan['mode']; width: number }[] = [];
  const flush = (count: number) => {
    const chars = pending.splice(0, count), spans: RichTextSpan[] = [];
    for (const item of chars) {
      const last = spans.at(-1);
      if (last?.mode === item.mode) last.text += item.char;
      else spans.push({ text: item.char, mode: item.mode });
    }
    lines.push({ spans, width: chars.reduce((sum, item) => sum + item.width, 0) });
  };
  for (const span of parseOriginRichText(text)) for (const char of span.text) {
    if (char === '\n') { flush(pending.length); continue; }
    if (char === '\r') continue;
    pending.push({ char, mode: span.mode, width: advance(char, span.mode, fontSize) });
    while (pending.length > 1 && pending.reduce((sum, item) => sum + item.width, 0) > width) {
      let split = pending.length - 1;
      for (let index = pending.length - 2; index >= 0; index--) {
        if (/[\s,+·=]/.test(pending[index].char)) { split = index + 1; break; }
      }
      flush(split);
    }
  }
  if (pending.length || !lines.length) flush(pending.length);
  return lines;
}

export function layoutFitTable(title: string, rows: FitTableRow[], fontSize: number, width: number) {
  const padding = fontSize * 0.55;
  const bodyFontSize = fontSize * 0.94;
  const headerLineHeight = fontSize * 1.55, bodyLineHeight = bodyFontSize * 1.55;
  const firstColumnWidth = width * 0.43;
  const header = wrapFitText(title, width - padding * 2, fontSize);
  const headerHeight = header.length * headerLineHeight + padding * 2;
  let top = headerHeight;
  const laidOutRows = rows.map(row => {
    const label = wrapFitText(row.label, firstColumnWidth - padding * 2, bodyFontSize);
    const value = wrapFitText(row.value, width - firstColumnWidth - padding * 2, bodyFontSize);
    const height = Math.max(label.length, value.length) * bodyLineHeight + padding * 2;
    const result = { top, height, label, value };
    top += height;
    return result;
  });
  return { width, height: top, padding, bodyFontSize, headerLineHeight, bodyLineHeight,
    firstColumnWidth, headerHeight, header, rows: laidOutRows };
}
