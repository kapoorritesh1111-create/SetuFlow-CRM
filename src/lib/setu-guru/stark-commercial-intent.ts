export function readStarkCommercialIntent(question: string) {
  const q = question.trim().toLowerCase();
  if (!q || q.startsWith('@') || /\b(?:hsn|hs[ -]code|tariffs?|gst|tax|item code|pricing calculator defaults?|quote status|order status|quote blockers?|send status|payment status)\b|\b(?:sf-[oq]-|q-\d)/.test(q)) return null;
  const sup = /\bstand[ -]?up\b|\bsup\b/.test(q);
  const center = /\bcent(?:er|re)[ -]?seal\b/.test(q);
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
  if (!catalog && !moq && !privateCost && !(scopes > 0 && (spec || estimate || workbookReference))) return null;
  return {q,sup,center,three,labels,manual,scopes,catalog,privateCost,workbookReference};
}
export const isStarkCommercialQuestion = (question: string) => readStarkCommercialIntent(question) !== null;
