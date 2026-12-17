export function safeMeetName(value:unknown):string{
  if(typeof value!=='string')return '';
  const clean=value.replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu,'').trim();
  return clean && !clean.includes('@') ? Array.from(clean).slice(0,64).join('') : '';
}
