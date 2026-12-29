import crypto from 'crypto';
import { FilterQuery, Model } from 'mongoose';

const CONSONANTS: Record<string, string> = {
  ক: 'k', খ: 'kh', গ: 'g', ঘ: 'gh', ঙ: 'ng',
  চ: 'ch', ছ: 'chh', জ: 'j', ঝ: 'jh', ঞ: 'n',
  ট: 't', ঠ: 'th', ড: 'd', ঢ: 'dh', ণ: 'n',
  ত: 't', থ: 'th', দ: 'd', ধ: 'dh', ন: 'n',
  প: 'p', ফ: 'f', ব: 'b', ভ: 'bh', ম: 'm',
  য: 'j', র: 'r', ল: 'l', শ: 'sh', ষ: 'sh', স: 's', হ: 'h',
};
// Letters written with a dot below; Unicode keeps them as two characters
const DOTTED: Record<string, string> = { য: 'y', ড: 'r', ঢ: 'rh' };
const VOWELS: Record<string, string> = {
  অ: 'o', আ: 'a', ই: 'i', ঈ: 'i', উ: 'u', ঊ: 'u', ঋ: 'ri', এ: 'e', ঐ: 'oi', ও: 'o', ঔ: 'ou',
};
const VOWEL_SIGNS: Record<string, string> = {
  'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ৃ': 'ri', 'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou',
};
const OTHERS: Record<string, string> = { 'ৎ': 't', 'ং': 'ng', 'ঃ': '', 'ঁ': '' };
const HASANTA = '্';
const NUKTA = '়';

/** Bengali letters and digits in Latin script; everything else is left as it is */
const transliterate = (text: string): string => {
  const chars = Array.from(text.normalize('NFC').replace(/[\u200c\u200d]/g, ''));
  let out = '';
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i];
    if (char in CONSONANTS) {
      const dotted = chars[i + 1] === NUKTA;
      out += dotted ? DOTTED[char] ?? CONSONANTS[char] : CONSONANTS[char];
      if (dotted) i += 1;
      const next = chars[i + 1];
      // A consonant carries an "a" sound unless a vowel sign or a joined letter follows, or the word ends
      const endsWord = next === undefined || !/[\u0980-\u09ff]/.test(next);
      if (!endsWord && next !== HASANTA && !(next in VOWEL_SIGNS)) out += 'a';
    } else if (char >= '০' && char <= '৯') {
      out += String(char.charCodeAt(0) - '০'.charCodeAt(0));
    } else {
      out += VOWELS[char] ?? VOWEL_SIGNS[char] ?? OTHERS[char] ?? (char === HASANTA ? '' : char);
    }
  }
  return out;
};

const MAX_LENGTH = 200;

/**
 * Address-friendly text: only a-z, 0-9 and single hyphens.
 * A title with nothing usable (for example Arabic only) gets a random slug, never an empty one.
 */
export const generateSlug = (title: string): string => {
  const slug = transliterate(title)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_LENGTH)
    .replace(/^-+|-+$/g, '');
  return slug || `item-${crypto.randomBytes(4).toString('hex')}`;
};

/** The slug itself, or the first free "slug-1", "slug-2", ... in the collection */
export const findFreeSlug = async <T extends { slug: string }>(
  model: Model<T>,
  baseSlug: string,
  excludeId?: string
): Promise<string> => {
  for (let counter = 0; ; counter += 1) {
    const slug = counter === 0 ? baseSlug : `${baseSlug}-${counter}`;
    const query = { slug, ...(excludeId ? { _id: { $ne: excludeId } } : {}) } as FilterQuery<T>;
    if (!(await model.exists(query))) return slug;
  }
};
