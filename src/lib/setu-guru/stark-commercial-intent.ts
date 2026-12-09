const dimensionsPattern = /(?<![\d.+-])(\d{1,4}(?:\.\d+)?)\s*(?:x|×|\bby\b)\s*(\d{1,4}(?:\.\d+)?)(?![\d.])/i;

export function readStarkFrameDimensions(question: string) {
  const match = dimensionsPattern.exec(question);
  if (!match || /^(?:\b(?:cm|inches|inch|ft)\b|in(?:$|[.!,?;])|["″])/i.test(question.slice(match.index + match[0].length).trim().split(/[?,;]/, 1)[0])) return null;
  if (/^\s*(?:x|×|by)\s*\d/i.test(question.slice(match.index + match[0].length))) return null;
  const widthMm = Number(match[1]);
  const heightMm = Number(match[2]);
  return widthMm > 0 && heightMm > 0 ? { widthMm, heightMm } : null;
}

export function readStarkCommercialIntent(question: string) {
  const q = question.trim().toLowerCase();
  if (!q || q.startsWith('@') || /\b(?:hsn|hs[ -]code|tariffs?|gst|tax|item code|pricing calculator defaults?|quote status|order status|quote blockers?|send status|payment status)\b|\b(?:sf-[oq]-|q-\d)/.test(q)) return null;
  const sup = /\bstand[ -]?up\b|\bsup\b/.test(q);
  const center = /\bcent(?:er|re|ral)(?:[ -]?seal\b|(?=\s+(?:pouch(?:es)?|rolls?)\b))/.test(q);
  const three = /\b(?:3|three)[ -]?side[ -]?seal\b|\b3ss\b/.test(q);
  const labels = /\blabels?\b/.test(q);
  const manual = /\b(?:flat[ -]?bottom|spout|shrink[ -]?sleeve|courier[ -]?bag)s?\b/.test(q);
  const scopes = [sup, center, three, labels, manual].filter(Boolean).length;
  const catalog = /\b(?:service famil(?:y|ies)|quoteable (?:formats?|products?|families)|what (?:can|could) (?:i|we) quote|what (?:products|families|formats) (?:can|could) (?:i|we) quote)\b/.test(q)
    || /\bpackaging (?:products?|families)\b/.test(q) && /\b(?:available|quoteable|published|which|list)\b/.test(q);
  const moq = /\b(?:moq|minimum (?:order|run|quantity)|minimum production run)\b/.test(q);
  const spec = /\b(?:construction|laminate|material|dimension|roll form|pouch form|zipper|add[ -]?on|finish|restriction|allowed|compatible|film|pe thickness)s?\b/.test(q);
  const estimate = /\b(?:prices?|pricing|calculate|estimate|per kg|per piece|auto[ -]?price|how much|can (?:i|we) quote|allowed quantity)\b/.test(q);
  const workbookReference = /\bsheet\s*[13]\b|\b(?:reference rate|workbook reference)\b/.test(q);
  const privateCost = /\b(?:material costs?|cost master|supplier costs?|internal costs?|margins?|wastage rate|machine rate|admin rate)\b/.test(q) && (scopes > 0 || /\bpackaging\b/.test(q));
  const dimensions = readStarkFrameDimensions(q);
  const dimensionalFrameRequest = Boolean(dimensions && scopes === 1 && (center || three) && !spec && !estimate && !/\b(?:stock|inventory|on hand|sold|ordered|delivered|how many|orders?)\b/.test(q));
  if (!catalog && !moq && !dimensionalFrameRequest && !privateCost && !(scopes > 0 && (spec || estimate || workbookReference))) return null;
  return {q,sup,center,three,labels,manual,scopes,catalog,privateCost,workbookReference,moq:moq || dimensionalFrameRequest,dimensions};
}
export const isStarkCommercialQuestion = (question: string) => readStarkCommercialIntent(question) !== null;

// Use only the immediately preceding user turn, only for a measurable follow-up to a
// packaging MOQ question. Do not send chat history, route context, or unrelated text.
export function resolveStarkFaqTurn(question: string, previousUserQuestion?: string): string {
  if (!previousUserQuestion) return question;
  const previous = readStarkCommercialIntent(previousUserQuestion);
  const size = readStarkFrameDimensions(question);
  if (!previous?.moq || previous.privateCost || previous.scopes !== 1 || !(previous.center || previous.three) || !size) return question;
  if (!/^\s*(?:(?:it(?:’s|'s| is)|size(?: is)?|dimensions?(?: are)?|actually)\s*[:=]?\s*)?\d+(?:\.\d+)?\s*(?:x|×|by)\s*\d+(?:\.\d+)?(?:\s*mm)?[.!?\s]*$/i.test(question)) return question;
  const roll = /\brolls?\b/.test(previous.q);
  const pouch = /\bpouche?s?\b/.test(previous.q);
  if (roll === pouch) return question;
  return `MOQ for ${previous.center ? 'Center Seal' : 'Three Side Seal'} ${roll ? 'roll' : 'pouch'} ${size.widthMm} x ${size.heightMm} mm`;
}
