type DownloadsApi = { save: (r: { filename: string; data: string }) => Promise<unknown> } | null;
type ClaudeHost = { use?: (name: string) => Promise<unknown> };

// I claude.ai-visaren går nedladdning bara via plattformens downloads-funktion.
// Utanför (vanlig hosting) används en vanlig nedladdningslänk.
const downloadsApi: Promise<DownloadsApi> = (() => {
  try {
    const host = (window as unknown as { claude?: ClaudeHost }).claude;
    if (!host?.use) return Promise.resolve(null);
    return host
      .use('downloads')
      .then((d) => (d as DownloadsApi) ?? null)
      .catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
})();

export async function download(name: string, text: string, type = 'text/plain') {
  const api = await downloadsApi;
  if (api) {
    try {
      await api.save({ filename: name, data: text });
    } catch {
      /* avböjt eller inte tillgängligt */
    }
    return;
  }
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch {
    /* nedladdning blockerad */
  }
}

/** Skalar ned ett foto till max 1024 px och JPEG, så att det får plats i lagringen. */
export function shrinkPhoto(file: File, max = 800): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.55));
    };
    img.onerror = reject;
    img.src = url;
  });
}

/**
 * Försöker hitta exakt position för en adress i bakgrunden och planerar om om det lyckas.
 * Där nätet är spärrat händer ingenting, och den lokala positionen ligger kvar.
 */
