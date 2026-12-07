/**
 * Paragraph/sentence-aware chunker. Approximates tokens as 4 characters,
 * which keeps a ~500-token target without a tokenizer dependency.
 */
export type TextChunk = {
  index: number;
  content: string;
  tokenCount: number;
};

const TARGET_CHARS = 2_000;
const OVERLAP_CHARS = 320;

function splitSentences(paragraph: string): string[] {
  const matches = paragraph.match(/[^.!?]+[.!?]+[\s]*|[^.!?]+$/g);
  return (matches ?? [paragraph])
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function hardSplit(text: string, maxChars: number): string[] {
  const parts: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + maxChars, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf(" ", end);
      if (boundary > start + maxChars / 2) {
        end = boundary;
      }
    }
    parts.push(text.slice(start, end).trim());
    start = end;
  }
  return parts.filter(Boolean);
}

export function chunkText(
  content: string,
  options: { targetChars?: number; overlapChars?: number } = {},
): TextChunk[] {
  const target = options.targetChars ?? TARGET_CHARS;
  const overlap = Math.min(options.overlapChars ?? OVERLAP_CHARS, Math.floor(target / 2));
  const paragraphs = content
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  const sentences: string[] = [];
  for (const paragraph of paragraphs) {
    for (const sentence of splitSentences(paragraph)) {
      if (sentence.length > target) {
        sentences.push(...hardSplit(sentence, target));
      } else {
        sentences.push(sentence);
      }
    }
  }

  const chunks: string[] = [];
  let current: string[] = [];
  let currentLength = 0;

  const flush = () => {
    const text = current.join(" ").trim();
    if (text) {
      chunks.push(text);
    }
  };

  for (const sentence of sentences) {
    if (currentLength + sentence.length + 1 > target && current.length) {
      flush();
      // Carry a sentence-level tail forward for context continuity.
      const tail: string[] = [];
      let tailLength = 0;
      for (let i = current.length - 1; i >= 0; i -= 1) {
        const candidate = current[i];
        if (tailLength + candidate.length > overlap) {
          break;
        }
        tail.unshift(candidate);
        tailLength += candidate.length + 1;
      }
      current = tail;
      currentLength = tailLength;
    }
    current.push(sentence);
    currentLength += sentence.length + 1;
  }
  flush();

  return chunks.map((text, index) => ({
    index,
    content: text,
    tokenCount: Math.max(1, Math.ceil(text.length / 4)),
  }));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) {
    return 0;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
