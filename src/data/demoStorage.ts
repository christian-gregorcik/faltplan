// Demon (bygget med --mode single) kan ligga på samma adress som den riktiga appen, t.ex. under
// /demo. Då delar de webbläsarens lagring. Utan egna nycklar skulle demons kö, cache och
// inställningar kunna hamna i den riktiga appen och skickas till firmans server vid nästa
// inloggning. Därför får varje nyckel i demon ett eget prefix. Måste importeras först.
if (import.meta.env.MODE === 'single') {
  const PREFIX = 'demo:';
  const p = Storage.prototype;
  const get = p.getItem,
    set = p.setItem,
    del = p.removeItem,
    key = p.key;
  p.getItem = function (k: string) {
    return get.call(this, PREFIX + k);
  };
  p.setItem = function (k: string, v: string) {
    set.call(this, PREFIX + k, v);
  };
  p.removeItem = function (k: string) {
    del.call(this, PREFIX + k);
  };
  p.key = function (i: number) {
    const own: string[] = [];
    for (let j = 0; j < this.length; j++) {
      const k = key.call(this, j);
      if (k?.startsWith(PREFIX)) own.push(k.slice(PREFIX.length));
    }
    return own[i] ?? null;
  };
  p.clear = function () {
    const mine: string[] = [];
    for (let j = 0; j < this.length; j++) {
      const k = key.call(this, j);
      if (k?.startsWith(PREFIX)) mine.push(k);
    }
    mine.forEach((k) => del.call(this, k));
  };
}
export {};
