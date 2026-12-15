const dimensionsPattern = /(?<![\d.+-])(\d{1,4}(?:\.\d+)?)(?:\s*mm)?\s*(?:x|×|\bby\b)\s*(\d{1,4}(?:\.\d+)?)(?![\d.])/i;

export function readStarkFrameDimensions(question: string) {
  const match = dimensionsPattern.exec(question);
  if (!match || /^(?:\b(?:cm|centimet(?:er|re)s?|m|met(?:er|re)s?|inches|inch|ft|feet)\b|in(?:$|[.!,?;])|["″])/i.test(question.slice(match.index + match[0].length).trim().split(/[?,;]/, 1)[0])) return null;
  if (/^\s*(?:mm\s*)?(?:x|×|by)\s*\d/i.test(question.slice(match.index + match[0].length))) return null;
  const widthMm = Number(match[1]);
  const heightMm = Number(match[2]);
  return widthMm > 0 && heightMm > 0 ? { widthMm, heightMm } : null;
}

export function readStarkCommercialIntent(question: string) {
  const q = question.trim().toLowerCase();
  if (!q || q.startsWith('@') || /\b(?:hsn|hs[ -]code|tariffs?|gst|tax|item code|pricing calculator defaults?|quote status|order status|quote blockers?|send status|payment status)\b|\b(?:sf-[oq]-|q-\d)/.test(q)) return null;
  const sup = /\bstand[ -]?up\b|\bstand\s+pouch(?:es)?\b|\bsup\b/.test(q);
  const center = /\bcent(?:er|re|ral)(?:[ -]?seal\b|(?=\s+(?:pouch(?:es)?|rolls?)\b))/.test(q);
  const three = /\b(?:3|three)[ -]?side[ -]?seal\b|\b3ss\b/.test(q)
    || /\b(?:3|three)[ -]?sidereal\s+(?:rolls?|pouch(?:es)?)\b/.test(q);
  const labels = /\blabels?\b/.test(q);
  const manual = /\b(?:flat[ -]?bottom|spout|shrink[ -]?sleeve|courier[ -]?bag)s?\b/.test(q);
  const scopes = [sup, center, three, labels, manual].filter(Boolean).length;
  const catalog = /\b(?:service famil(?:y|ies)|quoteable (?:formats?|products?|families)|what (?:can|could) (?:i|we) quote|what (?:products|families|formats) (?:can|could) (?:i|we) quote)\b/.test(q)
    || /\bpackaging (?:products?|families)\b/.test(q) && /\b(?:available|quoteable|published|which|list)\b/.test(q);
  const moq = /\b(?:moq|minimum (?:order|run|quantity)|minimum production run)\b/.test(q)
    || (scopes > 0 && /\bmog\b/.test(q));
  const spec = /\b(?:construction|laminate|material|dimension|roll form|pouch form|zipper|add[ -]?on|finish|restriction|allowed|compatible|film|pe thickness)s?\b/.test(q);
  const quoteCost = /\b(?:prices?|costs?|pricing|calculate|estimate|per kg|per piece|how much)\b/.test(q);
  const estimate = quoteCost || /\b(?:auto[ -]?price|can (?:i|we) quote|allowed quantity)\b/.test(q);
  const smallest = /\bsmallest\b[^.!?]{0,55}\b(?:sizes?|dimensions?|pouch(?:es)?)\b|\b(?:minimum|min)\s+(?:size|dimensions?)\b|\b(?:sizes?|dimensions?)\b[^.!?]{0,55}\bsmallest\b/.test(q);
  const largest = /\b(?:largest|biggest)\b[^.!?]{0,55}\b(?:sizes?|dimensions?|pouch(?:es)?)\b|\b(?:maximum|max)\s+(?:size|dimensions?)\b|\b(?:sizes?|dimensions?)\b[^.!?]{0,55}\b(?:largest|biggest)\b/.test(q);
  const supSizeExtreme: 'smallest' | 'largest' | 'both' | null = sup && scopes === 1 && (smallest || largest)
    ? (smallest && largest ? 'both' : smallest ? 'smallest' : 'largest') : null;
  const workbookReference = /\bsheet\s*[13]\b|\b(?:reference rate|workbook reference)\b/.test(q);
  const privateCost = /\b(?:material costs?|cost master|supplier costs?|internal costs?|margins?|wastage rate|machine rate|admin rate)\b/.test(q) && (scopes > 0 || /\bpackaging\b/.test(q));
  const dimensions = readStarkFrameDimensions(q);
  const dimensionalFrameRequest = Boolean(dimensions && scopes === 1 && (center || three) && !spec && !estimate && !/\b(?:stock|inventory|on hand|sold|ordered|delivered|how many|orders?)\b/.test(q));
  if (!catalog && !moq && !dimensionalFrameRequest && !privateCost && !supSizeExtreme && !(scopes > 0 && (spec || estimate || workbookReference))) return null;
  return {q,sup,center,three,labels,manual,scopes,catalog,privateCost,workbookReference,moq:moq || dimensionalFrameRequest,dimensions,quoteCost,supSizeExtreme};
}
export const isStarkCommercialQuestion = (question: string) => readStarkCommercialIntent(question) !== null;

// Use only the immediately preceding user turn, only for a measurable or explicit
// price follow-up to a packaging question. Do not send chat history or unrelated text.
export function resolveStarkFaqTurn(question: string, previousUserQuestion?: string): string {
  if (!previousUserQuestion) return question;
  const previous = readStarkCommercialIntent(previousUserQuestion);
  if (!previous || (!previous.moq && !previous.quoteCost) || previous.privateCost
    || previous.scopes !== 1 || !(previous.center || previous.three)) return question;
  const roll = /\brolls?\b/.test(previous.q);
  const pouch = /\bpouche?s?\b/.test(previous.q);
  if (roll === pouch) return question;
  const form = `${previous.center ? 'Center Seal' : 'Three Side Seal'} ${roll ? 'roll' : 'pouch'}`;
  if (previous.dimensions && /^(?:(?:and\s+)?(?:what(?:[’']s| is| will be)\s+(?:the\s+)?(?:cost|price)|(?:the\s+)?(?:cost|price)))[.!?\s]*$/i.test(question.trim())) {
    const sizeType = /\bfinished (?:pouch |bag )?(?:dimensions?|size|width|height)\b/.test(previous.q) ? ' finished size' : '';
    return `Price for ${form}${sizeType} ${previous.dimensions.widthMm} x ${previous.dimensions.heightMm} mm`;
  }
  const size = readStarkFrameDimensions(question);
  if (!size || !/^\s*(?:(?:it(?:’s|'s| is)|size(?: is)?|dimensions?(?: are)?|actually)\s*[:=]?\s*)?\d+(?:\.\d+)?(?:\s*mm)?\s*(?:x|×|by)\s*\d+(?:\.\d+)?(?:\s*mm)?[.!?\s]*$/i.test(question)) return question;
  const subject = previous.moq ? `MOQ${previous.quoteCost ? ' and price' : ''}` : 'Price';
  return `${subject} for ${form} ${size.widthMm} x ${size.heightMm} mm`;
}
