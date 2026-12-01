export type Site = { name: string; url: string; also?: string[] }

/** Pages Lyra can open by name. `also` lists other things a person might call the page. */
export const SITES: Site[] = [
  { name: 'YouTube', url: 'https://www.youtube.com' },
  { name: 'YouTube Music', url: 'https://music.youtube.com', also: ['music'] },
  { name: 'Spotify', url: 'https://open.spotify.com' },
  { name: 'SoundCloud', url: 'https://soundcloud.com' },
  { name: 'Google', url: 'https://www.google.com' },
  { name: 'Gmail', url: 'https://mail.google.com', also: ['my email'] },
  { name: 'Google Maps', url: 'https://maps.google.com', also: ['maps'] },
  { name: 'GitHub', url: 'https://github.com' },
  { name: 'Wikipedia', url: 'https://www.wikipedia.org' },
  { name: 'Reddit', url: 'https://www.reddit.com' },
  { name: 'Netflix', url: 'https://www.netflix.com' },
  { name: 'Twitch', url: 'https://www.twitch.tv' },
  { name: 'Amazon', url: 'https://www.amazon.com' },
  { name: 'Facebook', url: 'https://www.facebook.com' },
  { name: 'Instagram', url: 'https://www.instagram.com' },
  { name: 'Twitter', url: 'https://x.com' },
  { name: 'WhatsApp', url: 'https://web.whatsapp.com' },
  { name: 'ChatGPT', url: 'https://chatgpt.com' },
  { name: 'TikTok', url: 'https://www.tiktok.com' },
  { name: 'LinkedIn', url: 'https://www.linkedin.com' },
  { name: 'The news', url: 'https://news.google.com', also: ['news'] },
  { name: 'The weather', url: 'https://www.google.com/search?q=weather', also: ['weather'] },
]

function plain(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function searchUrl(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(query.trim())}`
}

export function youtubeSearchUrl(query: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query.trim())}`
}

export function youtubeMusicSearchUrl(query: string): string {
  return `https://music.youtube.com/search?q=${encodeURIComponent(query.trim())}`
}

/** A known page by name, or a web address such as "github.com" or "github dot com". */
export function siteFor(text: string): { name: string; url: string } | null {
  const wanted = plain(text)
  if (!wanted) return null
  for (const site of SITES) {
    if (plain(site.name) === wanted || (site.also ?? []).some((other) => plain(other) === wanted)) {
      return { name: site.name, url: site.url }
    }
  }
  const address = text
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\s+dot\s+/g, '.')
    .replace(/\s+/g, '')
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/.test(address)) {
    return { name: address.replace(/^www\./, '').split('/')[0], url: `https://${address}` }
  }
  return null
}
