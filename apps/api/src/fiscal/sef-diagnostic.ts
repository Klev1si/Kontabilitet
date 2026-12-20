// Only fixed descriptions may leave the API. The response can echo identification
// numbers, verification codes, request bodies, certificates or a proxy's HTML.
export function sefReason(body: string, http: number): string {
  if (/^\s*<(?:!doctype|html|head|body)/i.test(body)) {
    return 'U kthye një faqe HTML. Përgjigjja mund të vijë nga një filtër rrjeti dhe nuk konfirmon problem me POS-in.';
  }
  const messages: string[] = [];
  function collect(value: unknown, depth: number) {
    if (depth > 3) return;
    if (typeof value === 'string') messages.push(value.slice(0, 500));
    else if (Array.isArray(value)) value.slice(0, 4).forEach(v => collect(v, depth + 1));
    else if (value && typeof value === 'object') {
      for (const [key, v] of Object.entries(value)) {
        if (/^(error|errors|message|detail|description|title|code|error_code|error_message|reason)$/i.test(key)) collect(v, depth + 1);
      }
    }
  }
  try { collect(JSON.parse(body), 0); } catch { collect(body, 0); }
  const text = messages.join(' ').toLowerCase().replace(/[_-]+/g, ' ').replace(/ë/g, 'e');
  const duplicate = /already (?:been )?(?:registered|exists|in use|used)|duplicate|i regjistruar|ekziston|perdorur/.test(text);
  if (duplicate && /coupon|kupon/.test(text)) return 'Përgjigjja tregon kupon të dyfishtë. Verifiko numrin në portal para se të vazhdosh.';
  if (duplicate && /\bpos\b|device|pajisj/.test(text)) return 'Përgjigjja tregon POS të regjistruar më parë. Për pajisje të re zgjidh një ID të lirë në këtë degë.';
  if (/fiscali[sz]ation (?:no|number)|numri? i fiskalizimit/.test(text)) return 'Përgjigjja përmend numrin e fiskalizimit. Krahasoje me emailin e testimit.';
  if (/application (?:id|number)|id e aplikimit/.test(text)) return 'Përgjigjja përmend ID-në e aplikimit. Kontrollo ID-në e testimit personal.';
  if (/verification code|kodi i verifikimit/.test(text)) return 'Përgjigjja përmend kodin e verifikimit të regjistrimit.';
  if (/\bcsr\b|certificate|certifikat/.test(text)) return 'Përgjigjja përmend kërkesën ose certifikatën e POS-it.';
  if (/signature|nenshkrim/.test(text)) return 'Përgjigjja përmend nënshkrimin digjital.';
  if (/branch (?:id|number)|dega/.test(text)) return 'Përgjigjja përmend degën. Kontrollo ID-në e degës së testimit.';
  if (/\bpos\b|posid/.test(text)) return 'Përgjigjja përmend POS-in. Verifiko ID-në dhe regjistrimin e tij.';
  if (/\bnui\b|business id|personal number|numri personal/.test(text)) return 'Kontrollo që identifikuesi personal përputhet me aplikimin për testim.';
  if (http === 403) return 'Qasja u refuzua pa një shkak të identifikueshëm. Kjo nuk provon se POS-i është i zënë.';
  if (http === 429) return 'Shumë kërkesa në një periudhë të shkurtër.';
  if (http >= 500) return 'Shërbimi i testimit ose ndërmjetësi i tij raportoi gabim.';
  return 'Përgjigjja nuk përmban një arsye të njohur që mund të shfaqet pa të dhëna private.';
}
