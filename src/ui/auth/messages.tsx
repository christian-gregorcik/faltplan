// Felmeddelanden på inloggningssidorna.

/** Supabase svarar på engelska. De vanligaste felen på svenska, resten som de är. */
export function translate(message: string): string {
  if (/invalid login credentials/i.test(message)) return 'Fel e-post eller lösenord.';
  if (/email not confirmed/i.test(message)) return 'Bekräfta e-postadressen först. Länken finns i mejlet.';
  if (/rate limit|too many/i.test(message)) return 'För många försök. Vänta en stund och försök igen.';
  if (/password should be|weak password/i.test(message)) return 'Lösenordet är för svagt. Välj ett längre.';
  if (/same password|different from the old/i.test(message)) return 'Välj ett annat lösenord än det gamla.';
  if (/invalid totp|invalid code|code.*(expired|invalid)/i.test(message))
    return 'Fel kod. Koden byts var 30:e sekund, prova den som visas nu.';
  if (/failed to fetch|network/i.test(message)) return 'Ingen kontakt med servern. Kontrollera nätet.';
  return message;
}

/** Felet från ett kastat värde, på svenska. */
export const messageOf = (e: unknown) => translate(e instanceof Error ? e.message : String(e));

/** Ett fel under formuläret. Skärmläsare läser upp det direkt. */
export function ErrorText({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p className="small text-error m-0" role="alert">
      {text}
    </p>
  );
}
