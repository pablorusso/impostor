import { isCategoryKey } from './words';

// Parsers for everything a client sends. Each returns the cleaned value, or null when the
// input cannot be accepted. The limits bound how large a stored game can get.

export const NAME_MAX_LENGTH = 30;
export const WORD_MAX_LENGTH = 40;
export const CUSTOM_WORDS_MAX = 200;
export const IMPOSTORS_MAX = 10;

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  // Control characters are dropped and runs of whitespace collapse to one space, so two
  // names that look the same on screen are the same string.
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function parseName(value: unknown): string | null {
  const name = cleanText(value);
  if (!name || name.length > NAME_MAX_LENGTH) return null;
  return name;
}

/** Game codes are matched in upper case everywhere, so this is the single place that normalizes them. */
export function parseCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9]{5}$/.test(code) ? code : null;
}

export function parseCategories(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;

  const categories: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !isCategoryKey(item)) return null;
    if (!categories.includes(item)) categories.push(item);
  }
  return categories;
}

export function parseCustomWords(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > CUSTOM_WORDS_MAX) return null;

  const words: string[] = [];
  for (const item of value) {
    const word = cleanText(item);
    if (word === null || word.length > WORD_MAX_LENGTH) return null;
    if (word) words.push(word.toLowerCase());
  }
  return words;
}

export function parseImpostorRange(min: unknown, max: unknown): { min: number; max: number } | null {
  const parsedMin = min === undefined ? 1 : Number(min);
  const parsedMax = max === undefined ? parsedMin : Number(max);
  if (!Number.isInteger(parsedMin) || !Number.isInteger(parsedMax)) return null;
  if (parsedMin < 1 || parsedMax < parsedMin || parsedMax > IMPOSTORS_MAX) return null;
  return { min: parsedMin, max: parsedMax };
}
