export type VoiceLocale = 'en-US' | 'bn-BD';

export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' Code snippet omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>]+/g, ' ')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectSpeechLocale(
  text: string,
  fallback: VoiceLocale = 'en-US'
): VoiceLocale {
  if (!text) return fallback;
  const bengaliMatches = text.match(/[\u0980-\u09FF]/g);
  if (bengaliMatches && bengaliMatches.length >= 2) {
    return 'bn-BD';
  }
  return fallback;
}

export function splitSpeechSentences(text: string, maxChunkLength = 220): string[] {
  const clean = stripMarkdownForSpeech(text);
  if (!clean) return [];

  // Split on English (. ! ?) and Bengali dari (।) sentence boundaries
  const rawParts = clean
    .split(/(?<=[.!?।])\s+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const part of rawParts) {
    if (part.length <= maxChunkLength) {
      chunks.push(part);
      continue;
    }
    // Further split oversized sentences on commas or word boundaries
    const words = part.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= maxChunkLength) {
        current += ' ' + word;
      } else {
        chunks.push(current);
        current = word;
      }
    }
    if (current) chunks.push(current);
  }

  return chunks;
}
