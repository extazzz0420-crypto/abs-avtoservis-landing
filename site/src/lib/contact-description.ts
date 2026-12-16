/** On-page rules for the no-network demo. Return a curated ID, never the entered text. */
const patterns = {
  'suspension-knock': [/стук|стуч/u, /кочк|неровност|ям/u],
  'crooked-steering-wheel': [/рул[ьяеюи]|рулев/u, /крив|неровн|перекос/u],
  'uneven-tire-wear': [/шин|резин/u, /износ|стира/u, /неровн|неравномерн|с одной сторон/u],
  'brake-noise': [/тормоз|тормож/u, /шум|скрип|скрежет/u],
  'ac-warm-air': [/кондиционер|климат/u, /не (?:холод|охлажд|работ)|тепл[оыая]/u],
  'body-dent': [/вмятин/u, /кузов|двер|крыл|бампер|капот|кры[шж]/u],
} as const;
type SymptomId = keyof typeof patterns;
type DescriptionResult =
  | { kind: 'match'; symptomId: SymptomId }
  | { kind: 'invalid' | 'private' | 'unclear' };

export function interpretDemoDescription(input:string):DescriptionResult {
  const clean = input.trim();
  if (clean.length < 5 || clean.length > 220) return {kind:'invalid'};
  if (/@|https?:|(?:\d[\s()+-]*){7}|(?:^|\s)(?:vin|вин|госномер)|\b[A-HJ-NPR-Z0-9]{17}\b/iu.test(clean)) {
    return {kind:'private'};
  }
  const normalized = clean.toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^а-яa-z0-9 ]/gu,' ').replace(/\s+/gu,' ').trim();
  if (/(?:^|\s)(?:без|нет|не)\s+(?:шум|скрип|скрежет|стук|стуч|перекос|крив|вмятин)/u.test(normalized)) {
    return {kind:'unclear'};
  }
  const candidates = (Object.keys(patterns) as SymptomId[]).filter(key=>patterns[key].every(rule=>rule.test(normalized)));
  return candidates.length===1 ? {kind:'match',symptomId:candidates[0]} : {kind:'unclear'};
}
